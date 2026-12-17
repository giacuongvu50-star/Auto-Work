import type { PlanTask } from '../types';

export interface VideoIdeaSuggestion { id:string; title:string; summary:string; intent:string }

/** 可编辑的创作方向，不把建议当成已证实的产品事实或素材观察。 */
export function videoIdeaSuggestions(task: Pick<PlanTask,'topic'|'angle'|'goal'>, savedIntent=''): VideoIdeaSuggestion[] {
  const topic=task.topic?.trim(),angle=task.angle?.trim();
  if(!topic)return savedIntent.trim()?[{id:'saved',title:'沿用已保存的想法',summary:savedIntent.trim(),intent:savedIntent.trim()}]:[];
  const subject=`围绕「${topic}」`;
  const context=(angle?`任务切入角度：${angle}。`:'')+(task.goal?.trim()?`任务目标：${task.goal.trim()}。`:'');
  const make=(id:string,title:string,summary:string,direction:string):VideoIdeaSuggestion=>({id,title,summary,intent:`${subject}制作视频。${context}${direction}`});
  let choices:VideoIdeaSuggestion[];
  if(/报价|价格|成本|预算/.test(topic))choices=[
    make('breakdown','拆解报价组成',`解释「${topic}」背后的成本与工作量。`,'按需求范围、设计开发和后续维护拆开讲清，画面逐项对应；只使用已确认的信息，不编造具体报价或客户案例。'),
    make('compare','对比不同需求',`用需求差异展开「${topic}」，让观众看到差别在哪里。`,'先列出要比较的需求，再逐项对照功能范围和交付内容；差异用清晰画面呈现，不凭空设定价格或效果。'),
    make('checklist','整理报价前的确认项',`把「${topic}」变成观众能使用的提问清单。`,'围绕要做什么、交付哪些内容、后续如何维护组织镜头，最后提示先确认需求再比较报价；不编造承诺。'),
  ];
  else if(/自拍|肖像|人像|人物照/.test(topic))choices=[
    make('natural','自然生活感',`按「${topic}」呈现自然光、神态与轻微动作。`,'沿用任务已确定的人物与环境，镜头像日常手机记录；动作轻微、皮肤自然，不自行指定年龄、性别或服装。'),
    make('detail','突出人物细节',`围绕「${topic}」选择值得观察的表情和动作。`,'先稳定呈现人物，再用一个细小动作表现状态；保持机位、光线和人物设定一致，不添加未确认台词。'),
    make('scene','带出场景氛围',`让「${topic}」中的人物与环境形成联系。`,'先交代任务已确定的环境，再回到人物的主要动作；环境声随画面自然变化，不新增故事背景。'),
  ];
  else if(/教程|步骤|如何|怎么做|入门|操作/.test(topic))choices=[
    make('steps','按步骤演示',`把「${topic}」拆成容易跟上的步骤。`,'先交代要完成的事，再依次展示关键步骤和结果；每镜只突出一个动作，不编造工具界面或操作结果。'),
    make('problem','从具体问题切入',`先说明「${topic}」要解决什么，再展开方法。`,'用任务中的真实问题开场，接着给出做法与核对点；未提供的事实和效果不补写。'),
    make('result','先展示结果',`让观众先理解「${topic}」的目标，再看过程。`,'先呈现已确认的目标或结果，再倒回关键步骤；尚未有真实结果时明确作为示意，不声称已经完成。'),
  ];
  else choices=[
    make('task','沿用任务切入',angle||`直接展开「${topic}」。`,'围绕任务已有信息展开，先交代主题，再呈现关键画面，最后自然收束；不要添加无关人物或场景。'),
    make('focus','突出一个重点',`从「${topic}」中选一个最值得讲清的点。`,'只围绕一个重点安排画面与动作，减少信息堆叠；将需要你确认的细节列出，不当作既定事实。'),
    make('process','展示过程与变化',`用连贯画面讲述「${topic}」。`,'按照开始状态、主要过程和结束状态安排镜头；沿用任务设定，不编造经历、数据或效果。'),
  ];
  if(savedIntent.trim())choices=[{id:'saved',title:'沿用已保存的想法',summary:savedIntent.trim(),intent:savedIntent.trim()},...choices];
  return choices;
}

export function videoIdeaPlaceholder(task: Pick<PlanTask,'topic'|'angle'|'goal'>):string {
  const first=videoIdeaSuggestions(task)[0];
  return first?`例如：${first.intent}`:'描述这条任务想表达的内容、主要画面和动作；也可以先补充任务主题。';
}

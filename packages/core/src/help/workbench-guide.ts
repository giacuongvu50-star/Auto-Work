import type { ContentVariant, Diagnosis, GeneratedContent, Line, PlanTask, Profile, Strategy } from '../types';
import { hasRealProfile } from '../workspace/profile/profile-guard';
export type GuideStage='profile'|'direction'|'strategy'|'plan'|'copy'|'media'|'review'|'publish'|'published';
export type GuidePage='topics'|'chat'|'review'|'workshop'|'diagnosis'|'strategy'|'calendar'|'accounts'|'data'|'queue';
export type GuideAction=
 | {kind:'chat';label:string;message:string}
 | {kind:'navigate';label:string;page:GuidePage;taskId?:string;variantId?:string;taskStage?:'copy'|'media'|'publish';creativeKind?:'image'|'video'}
 | {kind:'confirm-strategy';label:string;strategyId:string}
 | {kind:'review-strategy';label:string;strategyId:string}
 | {kind:'plan';label:string};
export interface WorkbenchGuide {
 accountTask?:import('../accounts/tasks/account-task').AccountTaskContext;
 accountGuidance?:import('../creative/planning/creative-guidance').CreativeGuidance;
 reflection?:string;
 profileId:string|null;stage:GuideStage;title:string;why:string;question:string;how:string;
 actions:GuideAction[];taskId?:string;variantId?:string;topic?:string;strategyId?:string;
}
export interface GuideInput {
 line:Line|null;profile:Profile|null;diagnosis:Diagnosis|null;strategy:Strategy|null;tasks:PlanTask[];
 taskId?:string;content?:GeneratedContent|null;variantId?:string;mediaCount?:number;
 mediaState?:'working'|'attention'|'done';published?:boolean;publishing?:boolean;publishAttention?:boolean;hasAccount?:boolean;
}
export const GUIDE_STAGES:{id:GuideStage;label:string}[]=[
 {id:'profile',label:'了解你'},{id:'direction',label:'找方向'},{id:'strategy',label:'定策略'},
 {id:'plan',label:'排计划'},{id:'copy',label:'写内容'},{id:'media',label:'做素材'},
 {id:'review',label:'核对'},{id:'publish',label:'准备发布'},{id:'published',label:'看反馈'},
];
/**
 * 界面上只展示四步(docs/50 §3.1)；九阶段继续用于精确判断。
 * 四个入口和阶段名由 core 统一，避免 Onboarding / 全局引导 / 各页面各写一套。
 */
export const GUIDE_DISPLAY_STEPS:{id:'direction'|'plan'|'work'|'feedback';label:string;hint:string;page:GuidePage}[]=[
 {id:'direction',label:'找方向',hint:'明确方向',page:'chat'},
 {id:'plan',label:'排计划',hint:'把方向变成安排',page:'calendar'},
 {id:'work',label:'完成作品',hint:'准备文案与画面',page:'workshop'},
 {id:'feedback',label:'发布与反馈',hint:'核对发布并看反馈',page:'data'},
];
export function guideDisplayStep(stage:GuideStage):number{
 if(stage==='plan')return 1;
 if(stage==='copy'||stage==='media'||stage==='review')return 2;
 if(stage==='publish'||stage==='published')return 3;
 return 0;
}
export function guideTask(tasks:PlanTask[],taskId?:string):PlanTask|undefined {
 return tasks.find(t=>t.id===taskId&&t.status!=='skipped')??[...tasks].filter(t=>!['published','skipped'].includes(t.status)).sort((a,b)=>a.date.localeCompare(b.date))[0]??[...tasks].filter(t=>t.status==='published').sort((a,b)=>b.date.localeCompare(a.date))[0];
}
export function deriveWorkbenchGuide(input:GuideInput):WorkbenchGuide {
 const {profile,diagnosis,strategy}=input;
 const base={profileId:profile?.id??null};
 const chat=(label:string,message:string):GuideAction=>({kind:'chat',label,message});
 const nav=(label:string,page:GuidePage):GuideAction=>({kind:'navigate',label,page});
 if(!hasRealProfile(profile))return {...base,stage:'profile',title:'先聊清楚你的起点',why:'先了解真实情况，后面的方向和计划才适合你。',question:input.line==='personal'?'最近有没有一件你想记录、分享，或者说说感受的事？':'你的产品想帮谁解决什么具体麻烦？可以从一个实际使用场景说起。',how:'直接在下面回答就可以；不用准备完整介绍，我会一次只问一个必要的问题。',actions:[chat('从一个问题开始','我还没想好，请从一个具体场景带我开始，一次只问我一个问题。')]};
 const continuingTask = input.taskId ? input.tasks.find(t => t.id === input.taskId && t.status !== 'skipped') : undefined;
 // 只有名字的档案仍需补齐起点，不能直接跳到诊断；已有策略的老用户按现有进度继续。
 if(!continuingTask&&!strategy&&hasRealProfile(profile)){
  const question=profile.kind==='product'
   ?!profile.problem?.trim()?'你的产品想解决什么具体麻烦？说一个实际场景就好。':!profile.targetUsers?.trim()?'通常是谁会遇到这个问题？先说最常见的一类人。':null
   :!profile.background?.trim()?'最近有没有一件你想记录、分享，或者说说感受的事？':null;
  if(question)return {...base,stage:'profile',title:'把起点补充清楚',why:'已有资料会保留，只补充决定后续方向所需的信息。',question,how:'直接在下面回答；聊清楚后保存到档案，再继续找方向。',actions:[chat('保存刚聊清的档案','请把这轮已经聊清的真实信息保存到我的档案，保留原有信息；缺少关键内容时先问我，不要猜测。')]};
 }
 const personal=profile.kind==='personal';
 if(!continuingTask&&!strategy){
  if(!diagnosis||(personal&&!diagnosis.trackRecommendations?.length))return {...base,stage:'direction',title:personal?'从经历里找一个值得尝试的方向':'先看看产品最值得讲什么',why:personal?'先找到可持续分享的内容，再决定在哪个平台做。':'结合产品资料找出优势和待补充项，避免一开始就盲目排内容。',question:personal?'你自己最想记录或分享什么？一个生活片段、经历或想法都可以。':'你现在更希望让人了解产品，还是促成第一次试用？',how:personal?'先说自己的想法；需要建议时再一起比较，也可以暂不选方向。':'先查看诊断结果，确认哪些判断符合实际，再制定推广方向。',actions:[chat(personal?'帮我推荐方向':'开始产品诊断',personal?'请根据我的档案推荐适合的赛道，并引导我比较后选一个。':'请诊断我的产品，用简单的话解释最值得先解决的一点，再引导我制定策略。')]};
  if(personal)return {...base,stage:'direction',title:'选一个先试的方向',why:'先集中验证一个方向，后续可以根据反馈调整。',question:'下面哪个方向更接近你愿意长期分享的内容？',how:'选择后会按这个方向拟定策略；也可以先说哪里不合适。',actions:[...(diagnosis.trackRecommendations??[]).slice(0,3).map(rec=>chat(`先试「${rec.trackName}」`,`选定赛道「${rec.trackName}」，请生成定位方案，并说明我下一步怎么核对。`)),nav('查看推荐依据','diagnosis')]};
  return {...base,stage:'strategy',title:'把诊断结论变成推广方向',why:'先定受众、内容重点和节奏，再安排具体作品。',question:'诊断里哪一点与你的实际情况最一致，哪一点需要调整？',how:'可以先聊清疑问；认可诊断方向后，生成一份可修改的策略。',actions:[chat('拟定推广策略','请根据已保存的档案与诊断生成推广策略，并带我逐项核对。'),nav('查看诊断','diagnosis')]};
 }
 if(!continuingTask&&strategy&&!strategy.confirmedAt)return {...base,stage:'strategy',strategyId:strategy.id,title:'一起核对这份策略',why:'确认受众、渠道和投入节奏，计划才不会偏离你的实际情况。',question:'这份方向有没有准确表达你的想法？哪一点需要改？',how:'先在工作台查看完整方向；不合适就在对话里说明。确认在核对弹层里完成，不另设并列按钮。',actions:[{kind:'review-strategy',label:'查看并确认方向',strategyId:strategy.id},nav('打开定位与规划查看','strategy')]};
 const task=guideTask(input.tasks,input.taskId);
 if(!task)return {...base,stage:'plan',title:'先安排一篇能完成的内容',why:'方向已经确认，用一个具体作品开始，比一次铺太多更容易执行。',question:personal?'你自己最想先记录或分享哪件事？暂时没有完整想法也没关系。':'第一篇你最想表达产品的哪一点？',how:'直接说一个想法，我会接着帮你确定渠道、日期和表达形式；也可以创建整月计划，按刚才聊定的内容先核对再生成。',actions:[{kind:'plan',label:'创建/定制计划'},chat('先聊第一篇','请引导我确定第一篇作品，一次只问一个必要问题。渠道、日期、选题明确后再整理作品行动卡。'),nav('查看内容日历','calendar')]};
 const content=input.content?.taskId===task.id?input.content:null;
 const variant:ContentVariant|undefined=content?.variants.find(v=>v.id===input.variantId)??content?.variants[0];
 const selected={taskId:task.id,variantId:variant?.id,topic:task.topic};
 const open=(label:string,taskStage:'copy'|'media'|'publish'):GuideAction=>({kind:'navigate',page:'calendar',label,taskId:task.id,variantId:variant?.id,taskStage});
 if(input.published||task.status==='published')return {...base,...selected,stage:'published',title:'作品发出后，先观察真实反馈',why:'用实际反馈决定下一篇，避免只凭感觉不停重做。',question:'这篇发布后，你观察到了什么？也可以先记录还没有反馈。',how:'查看数据或记录用户反馈，再讨论保留什么、调整什么。没有数据时不做效果结论。',actions:[nav('查看数据与反馈','data'),open('查看这篇发布记录','publish'),nav('选择下一篇','calendar')]};
 if(input.publishing||input.publishAttention)return {...base,...selected,stage:'publish',title:input.publishAttention?'先处理这篇发布的待办':'这篇已进入发布流程',why:'先核对现有流程，避免重复提交同一篇作品。',question:input.publishAttention?'发布过程中卡在了哪一步？':'可以先处理下一篇，或查看当前发布进度。',how:'打开发布队列查看实际状态；需要人工操作时按队列提示完成。',actions:[{kind:'navigate',page:'queue',label:'查看发布队列',taskId:task.id,variantId:variant?.id},open('回到这篇作品','publish')]};
 if(!variant?.body?.trim())return {...base,...selected,stage:'copy',title:task.status==='generating'?'文案正在准备，先等结果':'先把这篇要表达的事说清楚',why:'先说清你想表达的事和感觉，后面配图或做视频才有依据。',question:personal?`关于「${task.topic}」，你最想表达什么？可以是一个片段、感受或具体知识点。`:`关于「${task.topic}」，你最想让读者记住哪一点？`,how:'直接回答即可。我会结合已保存的选题整理文案，确认后带入任务；你也可以打开任务直接写。',actions:task.status==='generating'?[open('查看文案进度','copy')]:[chat('带我梳理这篇内容',`请引导我梳理任务「${task.topic}」（任务 ${task.id}）的内容，先问最需要明确的一点，不要马上代写。`),open('打开这篇任务','copy')]};
 const needsMedia=task.channel!=='zhihu'||variant.mediaKind==='video';
 if(input.mediaState==='working'||input.mediaState==='attention'||(needsMedia&&!input.mediaCount))return {...base,...selected,stage:'media',title:input.mediaState==='working'?'素材正在制作，可以稍后回来':input.mediaState==='attention'?'先处理尚未完成的素材':'给这篇内容准备合适的素材',why:'素材要帮助读者理解正文，先确定画面用途，再决定生成或使用已有素材。',question:input.mediaState?'先核对已保存的结果，还是继续处理未完成项？':personal?'你希望画面呈现什么感觉？可以说一个片段或参考。':'你想展示真实产品或过程，还是用示意图解释重点？',how:input.mediaState?'返回制作页查看逐项进度。已保存的内容会保留，重试前先确认失败原因。':'素材构思已随方案保存；进入制作页可修改。生成前核对张数或时长，也可以准备自己的素材。',actions:[open(input.mediaState?'查看素材进度':'打开素材制作','media'),open('先核对文案','copy'),...(task.status==='ready'?[open('使用已有素材，准备发布','publish')]:[])]};
 if(task.status!=='ready')return {...base,...selected,stage:'review',title:'发布前一起核对作品',why:'确认内容准确、素材对应、表达合适，再进入发布准备。',question:'标题和正文是否真实准确，图片或视频是否与这篇内容一致？',how:'打开这篇作品逐项检查，需要修改就先修改；核对后在审核页确认通过。',actions:[{kind:'navigate',page:'review',label:'核对文案并审核',taskId:task.id,variantId:variant?.id},open('查看素材','media')]};
 return {...base,...selected,stage:'publish',title:input.hasAccount?'最后核对发布信息':'先连接要发布的账号',why:'账号、素材和发布时间需要与你的发布意图一致。',question:input.hasAccount?'这篇准备现在发布，还是安排到另一个时间？':'这篇准备发布到哪个账号？',how:input.hasAccount?'打开发布准备页，选择素材、检查账号与时间，最后由你确认提交。':'打开这篇作品的发布准备，按清单连接账号；完成后用返回入口继续这篇，已选文案与素材会保留。',actions:input.hasAccount?[open('核对并准备发布','publish'),nav('检查发布账号','accounts')]:[open('连接账号并继续这篇发布','publish'),nav('管理发布账号','accounts')]};
}

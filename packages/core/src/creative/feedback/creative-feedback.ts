import type { CreativeKind } from '../../prompts/referenceCreative';
export interface CreativeFeedbackGoal { id: string; label: string; description: string; needsDetail?: boolean }
export interface CreativeFeedbackIssue { id: string; label: string; question: string; detailLabel?: string; goals: CreativeFeedbackGoal[] }
const common: CreativeFeedbackIssue[] = [
  {id:'readability',label:'字看不清',question:'怎样看起来更轻松？',goals:[
    {id:'less',label:'少一点字',description:'缩短标题和说明，每个画面只讲一个重点。'},
    {id:'closer',label:'把截图重点放大',description:'放大要看的截图区域，保留必要上下文，并标明局部展示。'}]},
  {id:'look',label:'画面不够好看',question:'你更喜欢哪种感觉？',goals:[
    {id:'clean',label:'简单清爽',description:'减少同屏元素，优先用一个主体把事情说清楚。'},
    {id:'light',label:'明亮轻快',description:'换成明亮的浅色背景，保留真实素材。'},
    {id:'dark',label:'沉稳一些',description:'换成深色背景，减少装饰，突出主体。'}]},
  {id:'focus',label:'重点没突出',question:'你想让人先注意到什么？',goals:[
    {id:'result',label:'先看到结果',description:'把素材里确实有的结果放在前面，再解释过程；不补造结果。'},
    {id:'title',label:'标题更直接',description:'把标题改得更具体，让人一眼知道这条在讲什么。'}]},
  {id:'crop',label:'内容被裁掉了',question:'这张画面想怎么展示？',goals:[
    {id:'full',label:'把原图展示完整',description:'使用完整取景，保留原图边缘；长图里的小字可能会变小。'},
    {id:'part',label:'只放大关键部分',description:'把你指定的顶部或中间区域作为重点，标明局部截图。',needsDetail:true}],detailLabel:'最想看清的是顶部还是中间？那里有什么？'},
  {id:'meaning',label:'和我的想法不符',question:'具体是哪一种情况？',goals:[
    {id:'direction',label:'表达方向偏了',description:'按你补充的意思调整表达，保留真实素材和已确认的事实。',needsDetail:true},
    {id:'fact',label:'有内容不准确',description:'依据你补充的事实修正，删去没有依据的说法。',needsDetail:true}],detailLabel:'哪句话或哪个画面不对？你希望表达什么？'},
];
export function creativeFeedbackIssues(kind: CreativeKind): CreativeFeedbackIssue[] {
  return [...common,...(kind==='video'?[
    {id:'pace',label:'节奏不合适',question:'节奏想怎样调整？',goals:[
      {id:'faster',label:'更紧凑一点',description:'精简重复讲述，缩短不必要的停留，保留重点。'},
      {id:'slower',label:'给我时间看清楚',description:'增加重点画面的停留，减少每段要读的字。'}]},
    {id:'voice',label:'配音说得不自然',question:'更接近你想要的说法是？',goals:[
      {id:'short',label:'句子短一点',description:'拆短配音句子，让停顿自然一些。'},
      {id:'plain',label:'别太像广告',description:'用日常说话的方式表达，减少口号和夸张措辞。'}]},
  ]:[]),{id:'other',label:'我想自己说',question:'你最想改哪里？',detailLabel:'用你自己的话说就好',goals:[]}];
}
export function creativeFeedbackNote(kind:CreativeKind,issueId:string,goalId:string,detail:string):string {
  const issue=creativeFeedbackIssues(kind).find(i=>i.id===issueId);
  if(!issue)throw Error('先选一个最想调整的问题');
  const goal=issue.goals.find(g=>g.id===goalId),extra=detail.trim();
  if(issue.goals.length&&!goal)throw Error('再选一下你想要的效果');
  if((!issue.goals.length||goal?.needsDetail)&&!extra)throw Error('补充一点具体内容，才能按你的意思改');
  if(extra.length>1200)throw Error('补充说明请控制在1200字以内');
  return [`这次最想调整：${issue.label}。`,goal?`希望改成：${goal.label}。${goal.description}`:'',extra?`我的补充：${extra}`:'','其余没有提到的内容尽量保留。'].filter(Boolean).join('\n');
}

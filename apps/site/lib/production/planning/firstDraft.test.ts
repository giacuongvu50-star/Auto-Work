import {it,expect,vi} from 'vitest';
import {parseProductionBrief,selectProductionConcept,type ProductionDevelopment} from '@gravity/core';
import {developStage} from './development';

const brief=parseProductionBrief({workflow:'studio',scriptType:'demo',duration:25,ratio:'9:16',audio:'native',intent:'拍一条宣传记忆提醒功能的短片'});
const cards=['甲','乙','丙'].map(opening=>({opening,expectation:'等一个回应',intendedAction:'将门关上',productMoment:'提醒写着留下这扇门',reveal:'门后的人举起手',change:'人物改变了决定',payoff:'出现结果'}));
function model(...replies:unknown[]){
  return {name:'test',complete:vi.fn(async()=>{
    const next=replies.shift();
    if(next===undefined)throw Error('意外调用');
    return {content:typeof next==='string'?next:JSON.stringify(next),toolCalls:[],finishReason:'stop' as const};
  })};
}
it('弱候选重拟，审稿不通过时重选，盲读者只看到开场',async()=>{
  const batch={mode:'promotion',cards};
  const reader={predictedEnding:'按时完成',curiosity:'对方会怎样回应'};
  const first='桌前的人看表，又看窗外。他在等一位客人。后来原封不动地按约完成。';
  const provider=model(batch,{index:-1,reason:'只换场景'},...cards,{index:1,reason:'第一轮理由'},
    first,reader,{pass:false,reason:'剧情兑现完全可预期'},...cards,{index:2,reason:'新理由'},
    '新稿有可见结果。',reader,{pass:true,reason:'动作兑现'});
  const dev:Partial<ProductionDevelopment>={};
  dev.concept=await developStage('concept',provider,brief,null,'',dev);
  const screenplay=await developStage('screenplay',provider,brief,null,'',dev);
  expect(screenplay).toBe('丙\n\n新稿有可见结果。');
  expect(dev.selectionReason).toBe('新理由');
  expect(dev.concept).toContain('开场：丙');
  expect(dev.concept).toContain('功能介入：提醒写着留下这扇门');
  expect(dev.concept).toContain('后段才揭示：门后的人举起手');
  const calls=vi.mocked(provider.complete).mock.calls as unknown as [{messages:{content:string}[] }][];
  const blind=JSON.parse(calls[7][0].messages[1].content);
  expect(Object.keys(blind)).toEqual(['opening']);
  expect(('乙\n'+first).startsWith(blind.opening)).toBe(true);
  expect(blind.opening).not.toContain('完成');
  expect(calls[9][0].messages[1].content).toContain('剧情兑现完全可预期');
});
it('淘汰的宣传构思不能改标为已定稿绕过复核',async()=>{
  const provider=model({mode:'promotion',cards},{index:-1,reason:'套路相同'},...Array(3).fill({mode:'given',concept:'绕过'}));
  await expect(selectProductionConcept(provider,brief)).rejects.toThrow('创意未通过选稿');
});
it('保留用户指定剧情，普通任务不触发宣传选稿',async()=>{
  const provider=model({mode:'given',concept:'沿用用户给定的场景'},'指定剧本');
  const dev:Partial<ProductionDevelopment>={};
  dev.concept=await developStage('concept',provider,brief,null,'',dev);
  expect(await developStage('screenplay',provider,brief,null,'',dev)).toBe('指定剧本');
  expect(provider.complete).toHaveBeenCalledTimes(2);
});
it('构思可用但表达遗漏时局部重写成稿，保留原选题',async()=>{
  const reader={predictedEnding:'相认',curiosity:'他为什么转身'};
  const provider=model('第一次写成的稿子。',reader,{pass:false,action:'rewrite',reason:'补上提醒改变决定的可见动作'},
    '修改后，提示出现，他转身。',reader,{pass:true,reason:'看得到结果'});
  const dev={concept:'保留的选题',selectionReason:'有具体期待'};
  const result=await developStage('screenplay',provider,brief,null,'',dev);
  expect(result).toContain('他转身');
  expect(dev.concept).toBe('保留的选题');
  expect(provider.complete).toHaveBeenCalledTimes(6);
});
it('已明确的超长对白先退回压缩，不让模型把不可演的稿件判合格',async()=>{
  const {reviewPromotionDraft}=await import('@gravity/core');
  const provider=model();
  const result=await reviewPromotionDraft(provider,{brief:{duration:5},screenplay:'甲说：“'+'等你来'.repeat(15)+'”'});
  expect(result).toMatchObject({rewrite:true,issue:expect.stringContaining('45个汉字')});
  expect(provider.complete).not.toHaveBeenCalled();
});
it('开场只能让人等着看能否履约时直接退回选题',async()=>{
  const {reviewPromotionDraft}=await import('@gravity/core');
  const provider=model({predictedEnding:'按时留好东西',curiosity:'只等履约'});
  const result=await reviewPromotionDraft(provider,{brief,screenplay:'摊主答应给顾客留一份，第二天顾客来取。'});
  expect(result.rewrite).toBe(false);
  expect(result.issue).toContain('未产生独立的观看期待');
  expect(provider.complete).toHaveBeenCalledTimes(1);
});

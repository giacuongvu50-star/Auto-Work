import {beforeEach,expect,it,vi} from 'vitest';
const h=vi.hoisted(()=>({context:'p',assets:[] as any[],profile:{id:'p',kind:'personal',background:'做排班表',resources:'截图'} as any,real:true,key:'',hot:vi.fn(),search:vi.fn(),complete:vi.fn(),add:vi.fn(),overview:[] as any[]}));
vi.mock('../../repo',()=>({getActiveProfile:async()=>h.profile,listAssets:async()=>h.assets,addAsset:(a:any)=>h.add(a),listPublishOverview:async()=>h.overview}));
vi.mock('../../chat/memory/chatMemory',()=>({chatMemoryContext:()=>h.context}));
vi.mock('../../secrets',()=>({getMiniMaxKey:()=>h.key}));
vi.mock('../../llmProvider',()=>({hasRealProvider:()=>h.real,currentProvider:()=>({name:'real',complete:h.complete}),NO_PROVIDER_MSG:'请配置真实模型'}));
vi.mock('@gravity/core',async original=>({...await original<any>(),fetchCreativeHotlist:(...a:any[])=>h.hot(...a),searchCreativeReferences:(...a:any[])=>h.search(...a)}));
import {readAccountCoach,runAccountCoach,saveAccountKnowledge,completeAccountJourneyStep} from './accountCoach';
const topics={topics:[{title:'排班表先做哪一列',audience:'行政新人',hook:'先别填满整张表',outline:['展示实际表格','解释一个步骤'],reason:'用户做过，现有截图能支持',sourceIds:['hot_0']}]};
const reply=(value:unknown)=>({content:JSON.stringify(value),toolCalls:[],finishReason:'stop'});
beforeEach(()=>{vi.resetAllMocks();h.context='p';h.assets=[];h.profile={id:'p',kind:'personal',background:'做排班表',resources:'截图'};h.real=true;h.key='';h.overview=[];h.hot.mockResolvedValue({sourceName:'真实来源',sourceUrl:'https://www.douyin.com/hot',window:'来源当前话题',fetchedAt:Date.now(),expiresAt:Date.now()+7200000,items:[{title:'工作小技巧',rank:1,url:'https://www.douyin.com/hot/1'}]});h.complete.mockResolvedValue(reply(topics));h.add.mockImplementation(async a=>{if(!h.assets.some(x=>x.id===a.id))h.assets.push(a);return {inserted:true};});});
it('真实来源进入选题，结果保存与重开复用，显式刷新才重新调用',async()=>{
 const input={profileId:'p',action:'topics',experience:'做排班表'};
 const first=await runAccountCoach(input);expect(first.sources[0]).toMatchObject({kind:'hot',title:'工作小技巧'});expect((await readAccountCoach('p')).results[0].id).toBe(first.id);
 expect((await runAccountCoach(input)).id).toBe(first.id);expect(h.complete).toHaveBeenCalledOnce();await runAccountCoach({...input,refresh:true});expect(h.complete).toHaveBeenCalledTimes(2);
});
it('来源过期或获取失败时明确提示，不补假热点',async()=>{
 h.hot.mockResolvedValueOnce({items:[],expiresAt:Date.now()-1});const r=await runAccountCoach({profileId:'p',action:'topics',experience:'整理表格'});expect(r.sources).toEqual([]);expect(r.notices.join('')).toContain('过期');expect(r.topics![0].sourceIds).toEqual([]);
 h.hot.mockRejectedValueOnce(Error('来源不可用'));const next=await runAccountCoach({profileId:'p',action:'topics',experience:'整理表格',refresh:true});expect(next.notices.join('')).toContain('未读到');
});
it('没有真实模型时不保存模拟分析',async()=>{h.real=false;await expect(runAccountCoach({profileId:'p',action:'needs',comments:'怎么做？'})).rejects.toThrow('真实模型');expect(h.add).not.toHaveBeenCalled();});
it('评论按原话保存，需求引用真实行，并可由用户确认进入经验库',async()=>{
 h.complete.mockResolvedValue(reply({needs:[{category:'practical',summary:'可能需要模板',topic:'一张排班模板',sourceIds:['comment_1']}]}));const r=await runAccountCoach({profileId:'p',action:'needs',comments:'有没有模板？\n有没有模板？\n怎么修改？'});expect(r.sources).toHaveLength(2);expect(r.sources[0].text).toBe('有没有模板？');
 const id=await saveAccountKnowledge({profileId:'p',title:'需要模板',body:'原话：有没有模板？可能需要可修改的范例。',sourceRecordId:r.id});await saveAccountKnowledge({profileId:'p',title:'需要模板',body:'原话：有没有模板？可能需要可修改的范例。',sourceRecordId:r.id});expect((await readAccountCoach('p')).knowledge).toHaveLength(1);expect((await readAccountCoach('p')).knowledge[0].id).toBe(id);
});
it('合作草稿引用当前空间已保存作品，导入作品也能使用，不拿浏览量编造业绩',async()=>{
 h.overview=[{record:{id:'published',url:'https://www.xiaohongshu.com/explore/a',title:'实际作品'},task:null,latestMetric:{views:10}},{record:{id:'foreign',url:'https://example.com'},task:{profileId:'q'}}];
 h.complete.mockResolvedValue(reply({outreach:{introduction:'我提供表格整理',pitch:'希望了解你的需要',followup:'补充一份实际作品',sourceIds:['published','foreign']}}));const r=await runAccountCoach({profileId:'p',action:'outreach',offer:'整理表格',partner:'小团队'});expect(r.sources.map(s=>s.id)).toEqual(['published']);expect(r.outreach!.sourceIds).toEqual(['published']);expect(h.complete.mock.calls[0][0].messages[1].content).not.toContain('"views":10');
});
it('异步模型期间切换空间后不写入旧结果，跨空间请求和引用被拒绝',async()=>{
 h.complete.mockImplementation(async()=>{h.context='q';return reply(topics);});await expect(runAccountCoach({profileId:'p',action:'topics',experience:'做表格'})).rejects.toThrow('工作空间');expect(h.add).not.toHaveBeenCalled();h.context='p';await expect(saveAccountKnowledge({profileId:'p',title:'笔记',body:'内容',sourceRecordId:'foreign'})).rejects.toThrow('来源');await expect(readAccountCoach('q')).rejects.toThrow('起号空间');
});
it('起步进度逐项保存且不重复，模型失败不会清除之前的结果',async()=>{
 const first=await runAccountCoach({profileId:'p',action:'topics',experience:'做表格'});h.complete.mockRejectedValue(Error('网络中断'));await expect(runAccountCoach({profileId:'p',action:'topics',experience:'做表格',refresh:true})).rejects.toThrow('网络中断');expect((await readAccountCoach('p')).results[0].id).toBe(first.id);
 await completeAccountJourneyStep('p',0);await completeAccountJourneyStep('p',0);await completeAccountJourneyStep('p',1);expect((await readAccountCoach('p')).journey?.completed).toEqual([0,1]);
});
it('自动评论保留作品来源，重复采集仅时间变化时不重复付费分析，暂停守卫阻止保存',async()=>{
 const source={id:'real_comment',title:'本人作品 · 读者',text:'可以给模板吗？',url:'https://www.douyin.com/video/1234567890',capturedAt:1,kind:'comment' as const,origin:'platform' as const};
 h.complete.mockResolvedValue(reply({needs:[{category:'practical',summary:'可能需要模板',topic:'演示模板',sourceIds:[source.id]}]}));
 const input={profileId:'p',action:'needs',comments:'自动读取本人作品评论'};
 const r=await runAccountCoach(input,[source]);expect(r.sources[0]).toEqual(source);expect(r.notices.join('')).toContain('本人作品');
 expect((await runAccountCoach(input,[{...source,capturedAt:Date.now()}])).id).toBe(r.id);expect(h.complete).toHaveBeenCalledOnce();
 const before=h.assets.length;let checks=0;await expect(runAccountCoach({...input,refresh:true},[source],()=>{if(++checks>1)throw Error('已暂停');})).rejects.toThrow('已暂停');expect(h.assets).toHaveLength(before);
});

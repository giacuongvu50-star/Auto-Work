import {it,expect,vi} from 'vitest';
import {parseTopicDirection,retainTopicHistory} from './topic-discovery';
import type {CreativeHotSnapshot} from '../../providers/creativeHotlists';
import {discussTopics,suggestTopics} from '../../prompts/topicDiscovery';
const direction={summary:'路演计划书',platform:'xiaohongshu' as const,audience:'创业者',resources:'截图',keywords:['路演','计划书']};
const provider=(v:unknown)=>({complete:vi.fn().mockResolvedValue({content:JSON.stringify(v)})}) as any;
it('提炼方向和平台，未确定时只提问',async()=>{expect((await discussTopics(provider({message:'先发在哪？',direction:null}),{})).direction).toBeUndefined();expect((await discussTopics(provider({message:'这样可以吗',direction}),{})).direction).toEqual(direction);expect(()=>parseTopicDirection({...direction,platform:'wechat'})).toThrow();});
it('丢弃伪造的榜单和素材编号，但保留有效引用与普通建议',async()=>{const row={title:'自己做计划书',angle:'记录步骤',reason:'无相关热点，从实际经历开始',materialIds:['own'],sourceIds:[]};const input={direction,profile:{},materials:[{id:'own',title:'自己的图',type:'image'}]};expect(await suggestTopics(provider([row]),input)).toHaveLength(1);const fake=await suggestTopics(provider([{...row,sourceIds:['fake']}]),input);expect(fake[0].sourceIds).toEqual([]);const mixed=await suggestTopics(provider([{...row,materialIds:['own','fake'],sourceIds:['fake']}]),input);expect(mixed[0].materialIds).toEqual(['own']);expect(mixed[0].sourceIds).toEqual([]);});
it('公开搜索线索可以引用，但不会改成上榜记录',async()=>{const input={direction,profile:{},materials:[],sources:[{id:'search_1',title:'公开线索',url:'https://example.com',snippet:'内容',query:'路演',capturedAt:1}]};const p=provider([{title:'计划书',angle:'步骤',reason:'普通搜索线索',materialIds:[],sourceIds:['search_1']}]);expect((await suggestTopics(p,input))[0].sourceIds).toEqual(['search_1']);expect(p.complete.mock.calls[0][0].messages[0].content).toContain('搜索结果不代表上榜');});

it('选题直接生成并对截断返回清楚提示，不泄露 JSON 解析错误',async()=>{
 const p={complete:vi.fn().mockResolvedValue({content:'[{"title":',finishReason:'length'})} as any;
 await expect(suggestTopics(p,{direction,profile:{},materials:[]})).rejects.toThrow('未完整返回');
 expect(p.complete.mock.calls[0][0]).toMatchObject({reasoningEffort:'off',maxTokens:3000});
 expect(()=>parseTopicDirection({...direction,keywords:['路演','路演']})).toThrow('不同');
});
it('历史快照只保留最近30天、最多20份并去掉重复',()=>{
 const now=Date.UTC(2026,10,9),day=864e5;
 const snap=(fetchedAt:number):CreativeHotSnapshot=>({id:'',source:'xiaohongshu-topics',platform:'xiaohongshu',sourceName:'榜单',sourceUrl:'https://creator.xiaohongshu.com/new/inspiration',fetchedAt,expiresAt:fetchedAt+3600_000,window:'',query:'',items:[]});
 const recent=snap(now-day);
 expect(retainTopicHistory([snap(now-31*day),recent,recent],now).map(s=>s.fetchedAt)).toEqual([recent.fetchedAt]);
 const many=Array.from({length:25},(_,i)=>snap(now-(i+1)*day));
 const kept=retainTopicHistory(many,now);
 expect(kept).toHaveLength(20);
 expect(kept[0].fetchedAt).toBe(now-20*day);
 expect(kept[19].fetchedAt).toBe(now-day);
});
it('历史只保留前10条和趋势字段，避免撑破资产body上限',()=>{
 const now=Date.UTC(2026,10,9),day=864e5;
 const full:CreativeHotSnapshot={id:'',source:'douyin-topics',platform:'douyin',sourceName:'榜单',sourceUrl:'https://www.douyin.com/hot/1',fetchedAt:now-day,expiresAt:now+3600_000,window:'完整榜单',query:'',items:Array.from({length:30},(_,i)=>({id:'t'+i,title:'话题'+i,url:'https://www.douyin.com/hot/'+i,rank:i+1,kind:'topic',heatText:'10万',metrics:{heat:100},relatedWorks:[{url:'https://www.douyin.com/video/1',likes:1}]}))};
 const [compact]=retainTopicHistory([full],now);
 expect(compact.items).toHaveLength(10);
 expect(compact.items[0]).toMatchObject({id:'t0',title:'话题0',rank:1,metrics:{}});
 expect(compact.items[0].relatedWorks).toBeUndefined();
 expect(compact.window).toBe('');
 const huge=Array.from({length:20},(_,i)=>({...full,fetchedAt:now-(i+1)*day,items:Array.from({length:10},(_,j)=>({id:'x'+j,title:'x'.repeat(120),url:'u'.repeat(2000),rank:j+1,kind:'topic' as const,metrics:{}}))}));
 const bounded=retainTopicHistory(huge,now);
 expect(JSON.stringify(bounded).length).toBeLessThanOrEqual(35_000);
 expect(bounded[bounded.length-1]?.fetchedAt).toBe(now-day);
});

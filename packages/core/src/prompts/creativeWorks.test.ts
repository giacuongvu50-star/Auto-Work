import {it,expect,vi} from 'vitest';
import {recommendCreativeWorks,creativeWorkUrl} from './creativeWorks';
import {parseCreativeGuidance,creativeGuidanceRules} from '../creative/planning/creative-guidance';
const guidance={purpose:'product' as const,platform:'xiaohongshu' as const,background:'收纳架',audience:'小厨房',goal:'了解用途',resources:'操作实拍',presence:'hands' as const,direction:'demonstrate' as const,effect:'result' as const,preferences:'',product:{objective:'understand' as const,scene:'找调料',sellingPoint:'分层收纳',proof:'操作照片',approach:'scene' as const}};
const work={id:'real',title:'收纳过程',url:'https://www.xiaohongshu.com/explore/abcdef1234567890abcdef12',kind:'video' as const,source:'search' as const,fetchedAt:1,summary:'摘要',readStatus:'待核实'};
const provider=(value:unknown)=>({complete:vi.fn().mockResolvedValue({content:JSON.stringify(value),finishReason:'stop'})}) as any;
it('作品地址只允许具体作品，不把热搜、用户页或伪域名当作品',()=>{expect(creativeWorkUrl(work.url,'xiaohongshu')).toBe(work.url);for(const url of ['https://www.xiaohongshu.com/search_result?keyword=收纳','https://www.xiaohongshu.com.evil.test/explore/abcdef1234567890abcdef12','https://www.douyin.com/hot/123'])expect(creativeWorkUrl(url,'xiaohongshu')).toBeUndefined();expect(creativeWorkUrl('https://www.douyin.com/video/1234','douyin')).toBeTruthy();});
it('模型只能挑真实候选，不能发明URL、指标或视觉证据字段',async()=>{const p=provider([{id:'real',fit:'场景匹配',borrow:'可尝试按步骤展示',avoid:'不复制功效',needs:'需操作实拍',metrics:{likes:999},evidenceLevel:'visual'}]);const [r]=await recommendCreativeWorks(p,{guidance,topic:'收纳',kind:'video',candidates:[work],resources:[]});expect(r.work).toEqual(work);expect(r.evidenceLevel).toBe('metadata');expect(r).not.toHaveProperty('metrics');expect(p.complete.mock.calls[0][0].messages[0].content).toContain('高转化');});
it('不存在ID或重复作品拒绝；无候选不调用模型',async()=>{await expect(recommendCreativeWorks(provider([{id:'fake'}]),{guidance,topic:'收纳',kind:'video',candidates:[work],resources:[]})).rejects.toThrow('不存在');const p=provider([]);expect(await recommendCreativeWorks(p,{guidance,topic:'收纳',kind:'video',candidates:[],resources:[]})).toEqual([]);expect(p.complete).not.toHaveBeenCalled();});
it('产品资料严格解析，起号不残留产品宣称',()=>{expect(parseCreativeGuidance(guidance).product?.scene).toBe('找调料');expect(()=>parseCreativeGuidance({...guidance,product:{...guidance.product,proof:''}})).toThrow('证据');const account={...guidance,purpose:'account' as const,direction:'record' as const};expect(parseCreativeGuidance(account).product).toBeUndefined();expect(creativeGuidanceRules(account)).toContain('不得强行推广产品');});
it('相似搜索提炼短关键词，拒绝伪造URL与超长说明',async()=>{
 const {broadenCreativeWorkQueries}=await import('./creativeWorks');
 const input={guidance,topic:'小程序报价为什么差10倍',kind:'video' as const};
 expect(await broadenCreativeWorkQueries(provider(['软件开发 报价 差异','价格对比 成本拆解']),input)).toEqual(['软件开发 报价 差异','价格对比 成本拆解']);
 await expect(broadenCreativeWorkQueries(provider(['https://fake.test','价格对比']),input)).rejects.toThrow('无效');
});
it('区分截断、空输出和格式错误，任务关键词兜底不依赖模型',async()=>{
 const {broadenCreativeWorkQueries,fallbackCreativeWorkQueries}=await import('./creativeWorks');
 const input={topic:'小程序报价为什么差10倍',guidance,kind:'video' as const};
 const p=provider([]);p.complete.mockResolvedValue({content:'',finishReason:'length'} as any);
 await expect(broadenCreativeWorkQueries(p,input)).rejects.toThrow('未完整');
 p.complete.mockResolvedValue({content:'',finishReason:'stop'} as any);await expect(broadenCreativeWorkQueries(p,input)).rejects.toThrow('为空');
 p.complete.mockResolvedValue({content:'不是JSON',finishReason:'stop'} as any);await expect(broadenCreativeWorkQueries(p,input)).rejects.toThrow('解析');
 expect(fallbackCreativeWorkQueries(input)).toContain('价格对比 成本拆解');
});

it('检索使用主题词，去掉标题问句但保留核心主体',async()=>{
 const {compactCreativeWorkQuery}=await import('./creativeWorks');
 expect(compactCreativeWorkQuery('小程序报价为什么差10倍')).toBe('小程序 报价');
 expect(compactCreativeWorkQuery('装修费用到底花在哪里')).toBe('装修 费用');
 expect(compactCreativeWorkQuery('厨房收纳教程')).toBe('厨房 收纳 教程');
});

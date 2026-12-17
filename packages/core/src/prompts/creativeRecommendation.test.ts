import {it,expect,vi} from 'vitest';
import {recommendCreativeInputs,rankCreativeSearch} from './creativeRecommendation';
const input={topic:'PPT演示',kind:'video' as const,references:[{id:'r',title:'产品演示'}],materials:[{id:'o',title:'真实截图',evidence:'画面上有生成请求'}]};
const provider=(value:unknown)=>({complete:vi.fn().mockResolvedValue({content:JSON.stringify(value)})}) as any;
it('推荐不能捏造素材或参考ID',async()=>{await expect(recommendCreativeInputs(provider({query:'PPT',reason:'理由',referenceId:'r',materialIds:['invented']}),input)).rejects.toThrow('有效素材');await expect(recommendCreativeInputs(provider({query:'PPT',reason:'理由',referenceId:'invented',materialIds:['o']}),input)).rejects.toThrow('有效素材');});
it('缺少合适参考时保留真实搜索关键词，不编造网址',async()=>{const p=provider({query:'PPT 产品 演示',referenceId:null,materialIds:['o'],reason:'需搜索参考'});expect((await recommendCreativeInputs(p,input)).referenceId).toBeNull();expect(p.complete.mock.calls[0][0].messages[1].content).toContain('画面上有生成请求');});
it('搜索筛选只能返回真实候选下标',async()=>{await expect(rankCreativeSearch(provider([5]),'任务',[{title:'演示',url:'https://example.com',snippet:'摘要'}])).rejects.toThrow('有效结果');expect(await rankCreativeSearch(provider([]),'任务',[])).toEqual([]);});
it('已有真实参考时不要求多余的搜索关键词',async()=>{expect((await recommendCreativeInputs(provider({query:'',referenceId:'r',materialIds:['o'],reason:'复用参考'}),input)).referenceId).toBe('r');await expect(recommendCreativeInputs(provider({query:'',referenceId:null,materialIds:['o'],reason:'缺少参考'}),input)).rejects.toThrow('有效素材');});

it('可从较大的素材池选择多份输入，数量不按成品或原四份上限截断',async()=>{
 const materials=Array.from({length:12},(_,i)=>({id:`m${i}`,title:`素材 ${i}`}));
 const ids=materials.slice(4).map(a=>a.id);
 const p=provider({query:'',referenceId:'r',materialIds:ids,reason:'多份素材支持组合'});
 expect((await recommendCreativeInputs(p,{...input,topic:'制作6张图片',kind:'image',materials})).materialIds).toEqual(ids);
 expect(JSON.parse(p.complete.mock.calls[0][0].messages[1].content).materials).toHaveLength(12);
});
it('自主创作只选自有素材，不要求搜索词并拒绝夹带参考',async()=>{
 const p=provider({query:'',referenceId:null,materialIds:['o'],reason:'根据自己的截图安排'});
 expect((await recommendCreativeInputs(p,{...input,mode:'original',references:[]})).referenceId).toBeNull();
 await expect(recommendCreativeInputs(provider({query:'',referenceId:'r',materialIds:['o'],reason:'偷偷使用参考'}),{...input,mode:'original'})).rejects.toThrow('有效素材');
});

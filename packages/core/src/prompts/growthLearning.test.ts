import { GROWTH_CAUSES } from '../analytics/growth/growth-diagnosis';
import { expect, it, vi } from 'vitest';
import { analyzeGrowthLearning } from './growthLearning';
import type { LLMProvider } from '../providers/types';
import type { GrowthSignal } from '../analytics/growth/growth-learning';
const input={profile:{kind:'personal'},signal:{recordId:'r',views:1500,kind:'early'} as GrowthSignal,sources:[{id:'m',kind:'metrics' as const,title:'累计值',text:'1500次，发布48小时',capturedAt:1}],notices:['尚无评论或成片证据']};
const idea={hypothesisId:'hypothesis_1',topic:'下一条',audience:'新人',hook:'开头',outline:['拍摄真实过程'],keep:'题材',change:'时段'};
const diagnosis={verdict:'insufficient',headline:'只有累计播放量，尚不能解释原因',primaryHypothesisId:null,mechanism:'没有同条件互动比例或内容回应证据，不能把更多播放归因于题材。',evidence:[{sourceId:'m',quote:'1500次，发布48小时',meaning:'只能确认累计表现'}],checks:Object.keys(GROWTH_CAUSES).map(cause=>({cause,status:'unknown',finding:'缺少与该项对应的证据',evidenceIds:[],needed:'补充作品内容与相同观察时间的指标'})),nextCheck:'先读取同类作品的收藏率，检查是否有不同的内容回应'};
const valid={diagnosis,summary:'只有一次观察，需要验证',hypotheses:[{title:'题材可能相关',explanation:'待验证',alternative:'分发时段影响',evidenceIds:['m']}],ideas:[idea,{...idea,topic:'第二条'}]};
it('真实调用边界使用结构化验证；虚构引用会重试，而非直接显示',async()=>{
  const complete=vi.fn().mockResolvedValueOnce({content:JSON.stringify({...valid,hypotheses:[{...valid.hypotheses[0],evidenceIds:['fake']}]}),finishReason:'stop',toolCalls:[]}).mockResolvedValue({content:JSON.stringify(valid),finishReason:'stop',toolCalls:[]});
  const result=await analyzeGrowthLearning({name:'test',complete} as LLMProvider,input);
  expect(complete).toHaveBeenCalledTimes(2);expect(result.ideas[0].id).toBe('idea_1');
  const request=complete.mock.calls[0][0];expect(request.tier).toBe('flash');
  expect(JSON.parse(request.messages[1].content).sources).toEqual(input.sources);
});
it('演示模型不能产生看似真实的复盘',async()=>{const complete=vi.fn();await expect(analyzeGrowthLearning({name:'mock',complete} as LLMProvider,input)).rejects.toThrow('真实模型');expect(complete).not.toHaveBeenCalled();});
it('连续无效结果到达重试上限后失败',async()=>{const complete=vi.fn().mockResolvedValue({content:'{}',finishReason:'stop',toolCalls:[]});await expect(analyzeGrowthLearning({name:'test',complete} as LLMProvider,input)).rejects.toThrow();expect(complete).toHaveBeenCalledTimes(3);});

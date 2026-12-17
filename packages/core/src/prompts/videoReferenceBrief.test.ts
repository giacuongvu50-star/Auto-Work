import { expect, it, vi } from 'vitest';
import { parseVideoReferencePoints, summarizeVideoReference, videoReferenceChoice, type VideoReferenceBrief } from './videoReferenceBrief';
const observation:Omit<VideoReferenceBrief,'points'>={mode:'frames',notice:'仅画面',evidence:[{id:'frame-1',start:8,end:8,picture:'门打开，露出巷子',action:'',camera:'',speech:'',sound:'',uncertainty:'无法确认时间和出行目的'}]};
const point={kind:'opening',title:'先用动作带出场景',evidenceIds:['frame-1'],why:'可能让人更容易看懂空间关系',borrow:'用开门动作引出下一处场景'};
it('只接受有真实时间依据的最多三个借鉴点，禁止帧分析冒充声音分析',()=>{
 const parsed=parseVideoReferencePoints(JSON.stringify({points:[point]}),observation);
 expect(parsed[0].id).toBe('point-1');expect(videoReferenceChoice(parsed[0])).toContain(point.borrow);
 for(const points of [[{...point,evidenceIds:['made-up']}],[{...point,evidenceIds:[]}],[{...point,kind:'sound'}],Array(4).fill(point)])expect(()=>parseVideoReferencePoints(JSON.stringify({points}),observation)).toThrow();
 expect(parseVideoReferencePoints('{"points":[]}',observation)).toEqual([]);
});
it('有声视频允许声音建议，静音视频仍不允许',()=>{
 const raw=JSON.stringify({points:[{...point,kind:'sound'}]});
 expect(parseVideoReferencePoints(raw,{...observation,mode:'audio-video',hasAudio:true})).toHaveLength(1);
 expect(()=>parseVideoReferencePoints(raw,{...observation,mode:'audio-video',hasAudio:false})).toThrow('音轨');
});
it('只发一次摘要请求，原观察与未知原样传递；截断不能当成成功',async()=>{
 const complete=vi.fn().mockResolvedValue({content:JSON.stringify({points:[point]}),finishReason:'stop'});
 const result=await summarizeVideoReference({complete} as any,{} as any,observation);
 expect(result.evidence).toEqual(observation.evidence);
 expect(JSON.parse(complete.mock.calls[0][0].messages[1].content).evidence[0].uncertainty).toContain('无法确认');
 complete.mockResolvedValue({content:'{"points":[]}',finishReason:'length'});
 await expect(summarizeVideoReference({complete} as any,{} as any,observation)).rejects.toThrow('未完整');
 expect(complete).toHaveBeenCalledTimes(2);
});

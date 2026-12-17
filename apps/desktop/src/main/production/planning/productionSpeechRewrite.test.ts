import {expect,it,vi} from 'vitest';
import {rewriteProductionSpeech} from './productionSpeechRewrite';
const prep:any={id:'p',brief:{intent:'展示陶杯，不新增功效',revisions:['语气自然'],confirmedSpeech:[]},script:{shots:[{id:'s1',start:0,end:5,action:'转动陶杯'}]}};
const input={preparationId:'p',shot:0,kind:'voiceover' as const,speaker:'旁白',text:'这是手工做的陶杯。',direction:'spoken' as const};
it('改写携带当前项目镜头与原文，只返回候选',async()=>{
 const complete=vi.fn().mockResolvedValue({content:'{"text":"这只陶杯是手工做的。"}'});
 expect(await rewriteProductionSpeech({name:'test',complete} as any,prep,input)).toBe('这只陶杯是手工做的。');
 const request=complete.mock.calls[0][0],body=JSON.parse(request.messages[1].content);
 expect(body).toMatchObject({intent:prep.brief.intent,shot:{id:'s1'},line:{speaker:'旁白',text:input.text}});expect(request.tier).toBe('flash');
 expect(input.text).toBe('这是手工做的陶杯。');
});
it('过期方案和无效方向不得请求模型，截断结果不得采用',async()=>{
 const complete=vi.fn().mockResolvedValue({content:'{"text":"短句"}',finishReason:'length'}),provider:any={name:'test',complete};
 await expect(rewriteProductionSpeech(provider,prep,{...input,preparationId:'old'})).rejects.toThrow('有效');
 await expect(rewriteProductionSpeech(provider,prep,{...input,direction:'__proto__' as any})).rejects.toThrow('有效');expect(complete).not.toHaveBeenCalled();
 await expect(rewriteProductionSpeech(provider,prep,input)).rejects.toThrow('未完整');
});

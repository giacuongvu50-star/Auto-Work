import {expect,it,vi} from 'vitest';
import {draftGuidedSpeech,parseGuidedSpeechBrief} from './guidedSpeech';
const input={brief:{idea:'只说出门，不说去哪。',tone:'casual' as const,kind:'dialogue' as const},shot:{title:'推门',picture:'门外是巷子'},analysis:{limits:'时间和目的未知'},taskIntentAndPreference:'自拍转主观',userRevisions:['没有指定上班或下班']};
it('未商讨意思不能调用模型；原话、语气、事实边界完整传递，返回只是候选',async()=>{
 const complete=vi.fn().mockResolvedValue({content:JSON.stringify({options:['出门了，走吧。','走，出去啦。']})});
 await expect(draftGuidedSpeech({complete} as any,{...input,brief:{...input.brief,idea:' '}})).rejects.toThrow('先说说');
 expect(complete).not.toHaveBeenCalled();
 expect(await draftGuidedSpeech({complete} as any,input)).toEqual(['出门了，走吧。','走，出去啦。']);
 expect(JSON.parse(complete.mock.calls[0][0].messages[1].content)).toEqual(input);
});
it('精确原句可以只有一种；空白、截断和损坏输出不当作台词完成',async()=>{
 const complete=vi.fn().mockResolvedValue({content:'{"options":["走吧。"]}'});
 expect(await draftGuidedSpeech({complete} as any,input)).toEqual(['走吧。']);
 for(const result of [{content:'{"options":[]}'},{content:'{"options":[""]}'},{content:'{"options":["走吧。"]}',finishReason:'length'}]){
   complete.mockResolvedValue(result);await expect(draftGuidedSpeech({complete} as any,input)).rejects.toThrow();
 }
 expect(()=>parseGuidedSpeechBrief({...input.brief,tone:'invent'})).toThrow();
});

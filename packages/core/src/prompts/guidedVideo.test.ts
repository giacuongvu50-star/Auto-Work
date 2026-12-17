import { CREATIVE_VIDEO_ALIGNMENT_SYSTEM } from './creativePerspective';
import type { LLMProvider } from '../providers/types';
const understood={action:'original',goal:'石像场景',subject:'石像',referenceFocus:'构图',keep:['冷灰色石像'],change:[],avoid:[],needsReferenceUnderstanding:false,question:''};
const providerFor=(complete:any)=>({complete:(request:any)=>request.messages[0].content===GUIDED_VIDEO_INTENT_SYSTEM?Promise.resolve({content:JSON.stringify(understood),finishReason:'stop'}):request.messages[0].content===CREATIVE_VIDEO_ALIGNMENT_SYSTEM?Promise.resolve({content:JSON.stringify({matches:true,issues:[]}),finishReason:'stop'}):complete(request)}) as LLMProvider;
import { expect, it, vi } from 'vitest';
import { GUIDED_VIDEO_INTENT_SYSTEM, parseGuidedVideoOutline, guidedShotPrompt, planGuidedVideo, type GuidedVideoOutline } from './guidedVideo';
const outline: GuidedVideoOutline = { perspective:{camera:'external',narration:'none',basis:'测试用的外部机位要求'},understanding:'冷灰色采石场里的异常', changes:'保留慢慢靠近的感觉', continuity:'同一古旧石像，冷灰自然光', shots:[{speech:null,camera:'external',title:'先看到石像',picture:'工人站立，镜头慢慢靠近',prompt:'人物保持站立，镜头缓慢推进'},{speech:null,camera:'external',title:'看见布带',picture:'镜头停在布带边缘',prompt:'同一布带纤维细节，石像静止'}] };
it('借鉴说明须引用已有观察；参考转写不能直接成为已确认台词',async()=>{
 const referenceBrief={mode:'audio-video' as const,notice:'已观察',hasAudio:true,evidence:[{id:'s1',start:10,end:16,picture:'石像',action:'工人站定',camera:'推进',speech:'参考中的说话声',sound:'风声',uncertainty:'无'}],points:[]};
 const next={...outline,shots:outline.shots.map(s=>({...s,referenceUse:'借鉴推进构图，场景按用户想法改编',referenceEvidenceIds:['s1'],speech:{kind:'dialogue',speaker:'参考人物',text:'参考中的说话声'}}))};
 const complete=vi.fn().mockResolvedValue({content:JSON.stringify(next),finishReason:'stop'});
 const input={topic:'石像',guidance:{} as any,analysis:{} as any,preference:'借鉴构图',referenceBrief};
 const result=await planGuidedVideo(providerFor(complete),input);
 expect(result.shots[0].speech).toBeNull();expect(result.shots[0].speechRequested).toBe(true);
 next.shots[0].referenceEvidenceIds=['invented'];complete.mockResolvedValue({content:JSON.stringify(next),finishReason:'stop'});
 await expect(planGuidedVideo(providerFor(complete),input)).rejects.toThrow('借鉴依据');
});
it('方案严格限制镜头数量和内容，不能用残缺输出启动付费制作',()=>{
 expect(parseGuidedVideoOutline(JSON.stringify(outline))).toEqual(outline);
 expect(()=>parseGuidedVideoOutline(JSON.stringify({...outline,shots:[]}))).toThrow();
 expect(()=>parseGuidedVideoOutline(JSON.stringify({...outline,shots:[...outline.shots,{title:'',picture:'x',prompt:'x'}]}))).toThrow();
 expect(guidedShotPrompt(outline,0)).toContain('同一古旧石像');
 expect(guidedShotPrompt(outline,0)).toContain('无对白');
 expect(()=>guidedShotPrompt(outline,8)).toThrow('镜头不存在');
});
it('反馈和前一版一起交给编导；未完成输出不成为可生成方案',async()=>{
 const complete = vi.fn().mockResolvedValue({content:JSON.stringify(outline),finishReason:'stop'});
 const input = {topic:'石像',guidance:{} as any,analysis:{} as any,preference:'慢慢靠近',previous:outline,feedback:'人物不要走动'};
 await planGuidedVideo(providerFor(complete),input);
 const planned=JSON.parse(complete.mock.calls[0][0].messages[1].content);
 expect(planned.creativeIntent).toEqual(understood);expect(planned.previous).toEqual(outline);expect(planned).not.toHaveProperty('guidance');
 complete.mockResolvedValue({content:JSON.stringify(outline),finishReason:'length'});
 await expect(planGuidedVideo(providerFor(complete),input)).rejects.toThrow('完整返回');
});
it('参考图只能从已观察画面选取，并保持构图与外观顺序',async()=>{
 const selected={...outline,shots:outline.shots.map(s=>({...s,referenceFrameTimes:[3,0]}))};
 const complete=vi.fn().mockResolvedValue({content:JSON.stringify(selected),finishReason:'stop'});
 const input={topic:'石像',guidance:{} as any,analysis:{frameEvidence:[{time:0},{time:3}]} as any,preference:'构图'};
 expect((await planGuidedVideo(providerFor(complete),input)).shots[0].referenceFrameTimes).toEqual([3,0]);
 expect(guidedShotPrompt(selected,0)).toContain('参考图片1来自原视频3秒');
 selected.shots[0].referenceFrameTimes=[9];complete.mockResolvedValue({content:JSON.stringify(selected)});
 await expect(planGuidedVideo(providerFor(complete),input)).rejects.toThrow('未观察');
 selected.shots[0].referenceFrameTimes=[0,0];expect(()=>parseGuidedVideoOutline(JSON.stringify(selected))).toThrow('不同');
});

it('截断只自动重试一次，直接输出完整方案且不拼接残片',async()=>{
 const complete=vi.fn().mockResolvedValueOnce({content:'{"shots":[',finishReason:'length'}).mockResolvedValueOnce({content:JSON.stringify(outline),finishReason:'stop'});
 expect(await planGuidedVideo(providerFor(complete),{topic:'石像',guidance:{} as any,analysis:{} as any,preference:'保留低机位'})).toEqual(outline);
 expect(complete).toHaveBeenCalledTimes(2);
 expect(complete.mock.calls[0][0]).toMatchObject({reasoningEffort:'off',maxTokens:8000});
 expect(complete.mock.calls[1][0]).toMatchObject({reasoningEffort:'off',maxTokens:10000});
 expect(complete.mock.calls[1][0].messages).not.toContainEqual({role:'assistant',content:'{"shots":['});
 expect(complete.mock.calls[1][0].messages[1]).toEqual(complete.mock.calls[0][0].messages[1]);
});
it('结构损坏可以重新生成，连续失败不接受部分方案，网络异常不自动重发',async()=>{
 const input={topic:'石像',guidance:{} as any,analysis:{} as any,preference:'低机位'};
 const complete=vi.fn().mockResolvedValue({content:'{',finishReason:'stop'});
 await expect(planGuidedVideo(providerFor(complete),input)).rejects.toThrow('已自动重试一次');
 expect(complete).toHaveBeenCalledTimes(2);
 complete.mockClear().mockRejectedValue(new Error('服务不可用'));
 await expect(planGuidedVideo(providerFor(complete),input)).rejects.toThrow('服务不可用');
 expect(complete).toHaveBeenCalledTimes(1);
});

it('逐镜台词保留原句和说话者；旧版没有字段仍能读取，空台词不冒充完成',()=>{
 const speech={kind:'dialogue',speaker:'记录者',text:'走吧，今天也出去看看。'} as const;
 const next={...outline,shots:[{...outline.shots[0],speech},outline.shots[1]]};
 expect(parseGuidedVideoOutline(JSON.stringify(next)).shots[0].speech).toEqual(speech);
 expect(()=>parseGuidedVideoOutline(JSON.stringify({...next,shots:[{...next.shots[0],speech:{...speech,text:''}},next.shots[1]]}))).toThrow();
 const legacy={...outline,shots:outline.shots.map(({speech,...s})=>s)};
 expect(parseGuidedVideoOutline(JSON.stringify(legacy)).shots[0].speech).toBeUndefined();
 expect(guidedShotPrompt(next,0)).toContain('无对白');
});

it('加台词原话进入生成和核对；未商讨确认的模型台词不能写入脚本',async()=>{
 const feedback='第1镜加台词：“走吧，今天也出去看看。”，其他不变';
 const next={...outline,shots:[{...outline.shots[0],speech:{kind:'dialogue',speaker:'记录者',text:'走吧，今天也出去看看。'}},outline.shots[1]]};
 const requests:any[]=[];
 const complete=vi.fn(async(req:any)=>{requests.push(req);return {content:JSON.stringify(req.messages[0].content===GUIDED_VIDEO_INTENT_SYSTEM?understood:req.messages[0].content===CREATIVE_VIDEO_ALIGNMENT_SYSTEM?{matches:true,issues:[]}:next),finishReason:'stop'};});
 const result=await planGuidedVideo({complete} as any,{topic:'门前自拍',guidance:{} as any,analysis:{} as any,preference:'自己拿手机拍',previous:outline,feedback});
 expect(result.shots[0].speech).toBeNull();expect(result.shots[0].speechRequested).toBe(true);
 expect(JSON.parse(requests[1].messages[1].content).latestFeedback).toBe(feedback);
 expect(JSON.parse(requests[2].messages[1].content).request.latestFeedback).toBe(feedback);
 expect(JSON.parse(requests[2].messages[1].content).request.previousSpeech).toEqual(outline.shots.map((s,index)=>({index,speech:s.speech})));
});

it('新方案遗漏台词字段自动修正一次，不把缺失当作无台词',async()=>{
 const legacy={...outline,shots:outline.shots.map(({speech,...s})=>s)};
 const complete=vi.fn().mockResolvedValueOnce({content:JSON.stringify(legacy)}).mockResolvedValueOnce({content:JSON.stringify(outline)});
 await expect(planGuidedVideo(providerFor(complete),{topic:'石像',guidance:{} as any,analysis:{} as any,preference:'镜头慢点'})).resolves.toEqual(outline);
 expect(complete).toHaveBeenCalledTimes(2);expect(complete.mock.calls[1][0].messages.at(-1).content).toContain('台词字段');
});

it('旧稿中的下班背景不是事实；核对拒绝后改用中性出门画面并等待台词商讨，原始修改全程保留',async()=>{
 const neutral={...outline,understanding:'推门走进巷子',continuity:'同一扇门和巷子',shots:outline.shots.map((s,index)=>({...s,title:index?'走进巷子':'推门',picture:'从屋内推门走向巷子',prompt:'推门后向巷子里走',speech:null,speechRequested:index===0}))};
 const invented={...neutral,continuity:'傍晚下班回家',shots:neutral.shots.map((s,index)=>index?s:{...s,speech:{kind:'dialogue',speaker:'记录者',text:'今天下班晚了，走这条路回去。'}})};
 const requests:any[]=[];
 let attempts=0,checks=0;
 const complete=vi.fn(async(req:any)=>{
   requests.push(req);
   const system=req.messages[0].content;
   const value=system===GUIDED_VIDEO_INTENT_SYSTEM?understood:system===CREATIVE_VIDEO_ALIGNMENT_SYSTEM?(++checks===1?{matches:false,issues:['下班晚了与傍晚回家没有用户设定或参考证据，参考只显示从屋内出门到巷子。']}:{matches:true,issues:[]}):(++attempts===1?invented:neutral);
   return {content:JSON.stringify(value),finishReason:'stop'};
 });
 const userRevisions=['加一句台词','没说上班还是下班，只是从屋内出门到巷子'];
 const result=await planGuidedVideo({complete} as any,{topic:'vlog视频测试',guidance:{} as any,preference:'自拍转主观',analysis:{evidence:['0秒推门，3秒门外是巷子'],limits:'时间及出门目的未知'} as any,previous:invented as any,script:{title:'下班回家',body:'今天下班晚了'},userRevisions,feedback:'镜头慢一点，其他不变'});
 expect(result).toEqual(neutral);expect(attempts).toBe(2);expect(checks).toBe(2);
 for(const req of requests){
   const payload=JSON.parse(req.messages[1].content);
   const input=payload.request??payload;
   expect(input.userRevisions).toEqual(userRevisions);
   expect(input.latestFeedback).toBe('镜头慢一点，其他不变');
 }
 expect(requests[3].messages.at(-1).content).toContain('没有用户设定或参考证据');
});

it('两次背景核对都失败时不返回可制作方案',async()=>{
 const complete=vi.fn(async(req:any)=>({content:JSON.stringify(req.messages[0].content===GUIDED_VIDEO_INTENT_SYSTEM?understood:req.messages[0].content===CREATIVE_VIDEO_ALIGNMENT_SYSTEM?{matches:false,issues:['无依据地把出门写成下班回家']}:outline),finishReason:'stop'}));
 await expect(planGuidedVideo({complete} as any,{topic:'vlog视频测试',guidance:{} as any,preference:'加台词',analysis:{} as any})).rejects.toThrow('无依据地把出门写成下班回家');
 expect(complete).toHaveBeenCalledTimes(5);
});

it('已经由用户确认的台词在改画面时逐字保留，模型改写不能冒充再次确认',async()=>{
 const speech={kind:'dialogue' as const,speaker:'记录者',text:'出门啦。'};
 const next={...outline,shots:[{...outline.shots[0],speech},outline.shots[1]]};
 const complete=vi.fn().mockResolvedValue({content:JSON.stringify(next)});
 const input={topic:'推门',guidance:{} as any,analysis:{} as any,preference:'镜头慢一点',confirmedSpeech:[{index:0,speech}]};
 expect((await planGuidedVideo(providerFor(complete),input)).shots[0].speech).toEqual(speech);
 complete.mockResolvedValue({content:JSON.stringify({...next,shots:[{...next.shots[0],speech:{...speech,text:'早上上班去了。'}},next.shots[1]]})});
 expect((await planGuidedVideo(providerFor(complete),input)).shots[0]).toMatchObject({speech:null,speechRequested:true});
});

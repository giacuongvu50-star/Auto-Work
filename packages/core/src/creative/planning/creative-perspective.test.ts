import { expect, it, vi } from 'vitest';
import { parseCreativePerspective, shotCameraInstruction } from './creative-perspective';
import { parseCreativeGuidance } from './creative-guidance';
import { creativeIntentContext } from '../../prompts/creativeIntent';
import { GUIDED_VIDEO_INTENT_SYSTEM, planGuidedVideo, parseGuidedVideoOutline, guidedShotPrompt } from '../../prompts/guidedVideo';
import { CREATIVE_VIDEO_ALIGNMENT_SYSTEM } from '../../prompts/creativePerspective';
const perspective={camera:'mixed',narration:'unspecified',basis:'自拍与主观视角混合，按参考对应镜头'} as const;
const guide={purpose:'account',platform:'douyin',background:'生活记录',audience:'',goal:'Vlog测试',resources:'参考视频',presence:'hands',direction:'record',effect:'empathy',preferences:'不换成第三视角',perspective};
const shot={speech:null,camera:'selfie',title:'记录',picture:'记录者自己持机拍自己',prompt:'自拍画面',referenceFrameTimes:[0]};
const outline={perspective,understanding:'自拍与主观混合',changes:'调整机位',continuity:'同一生成角色',shots:[shot,{...shot,camera:'pov',picture:'从记录者眼前看街道',prompt:'主观眼平机位'}]};
const resolved={action:'reference_replica',goal:'复刻下方版本',subject:'生成角色',referenceFocus:'仅下方版本',keep:['自拍与主观混合'],change:['旧拍鞋主题'],avoid:['第三方跟拍','上下双屏对比'],needsReferenceUnderstanding:true,question:'',perspective};
const input={topic:'Vlog测试',guidance:guide as any,analysis:{frameEvidence:[{time:0}]} as any,preference:perspective.basis};
it('简报持久化视角；旧简报可读，Vlog不自动变成某一种机位',()=>{
 expect(parseCreativeGuidance(guide).perspective).toEqual(perspective);
 expect(parseCreativeGuidance({...guide,perspective:undefined}).perspective).toBeUndefined();
 expect(()=>parseCreativePerspective({...perspective,camera:'vlog'})).toThrow();
});
it('任务想法和已确认简报一起传递，不混用其他任务的要求',()=>{
 const assets=[{profileId:'p',taskId:'t',tags:['creative-guidance'],createdAt:1,body:JSON.stringify(guide)},{profileId:'p',taskId:'t',tags:['task-creative-intent'],createdAt:2,body:'保留下方版本'},{profileId:'p',taskId:'other',tags:['task-creative-intent'],createdAt:3,body:'外部跟拍'}] as any;
 const context=creativeIntentContext(assets,'p','t');
 expect(context).toContain('"camera":"mixed"');expect(context).toContain('保留下方版本');expect(context).not.toContain('外部跟拍');
});
it('结构化混合视角不能夹带外部机位，实际生成提示词明确摄影机关系',()=>{
 const parsed=parseGuidedVideoOutline(JSON.stringify(outline));
 expect(guidedShotPrompt(parsed,0)).toContain('由画面中的记录者自己持机');
 expect(guidedShotPrompt(parsed,1)).toContain('摄影机就是记录者的眼睛');
 expect(()=>parseGuidedVideoOutline(JSON.stringify({...outline,shots:[{...shot,camera:'external'},shot]}))).toThrow('视角与创作要求不一致');
 expect(shotCameraInstruction('external')).toContain('外部机位');
});
it('标签符合但实际画面仍由外部跟拍时，语义核对要求重写后才接受',async()=>{
 let plans=0,checks=0;
 const complete=vi.fn(async(req:any)=>{
  if(req.messages[0].content===GUIDED_VIDEO_INTENT_SYSTEM)return {finishReason:'stop',content:JSON.stringify(resolved)};
  if(req.messages[0].content===CREATIVE_VIDEO_ALIGNMENT_SYSTEM){checks++;return {finishReason:'stop',content:JSON.stringify(checks===1?{matches:false,issues:['第一镜虽然标为selfie，画面却从旁边跟拍记录者']}: {matches:true,issues:[]})};}
  plans++;return {finishReason:'stop',content:JSON.stringify(plans===1?{...outline,shots:[{...shot,picture:'摄影师在旁边跟拍拿相机的人'},outline.shots[1]]}:outline)};
 });
 const result=await planGuidedVideo({complete} as any,input);
 expect(plans).toBe(2);expect(checks).toBe(2);expect(result.shots[0].picture).toBe(shot.picture);
 expect(complete.mock.calls[3][0].messages.at(-1).content).toContain('从旁边跟拍');
});
it('连续跑偏不返回可制作方案',async()=>{
 const complete=vi.fn(async(req:any)=>({finishReason:'stop',content:JSON.stringify(req.messages[0].content===GUIDED_VIDEO_INTENT_SYSTEM?resolved:req.messages[0].content===CREATIVE_VIDEO_ALIGNMENT_SYSTEM?{matches:false,issues:['仍是第三视角']} : outline)}));
 await expect(planGuidedVideo({complete} as any,input)).rejects.toThrow('仍是第三视角');expect(complete).toHaveBeenCalledTimes(5);
});
it('核对服务失败不把未经核对的方案当作成功结果',async()=>{
 const complete=vi.fn(async(req:any)=>{
  if(req.messages[0].content===GUIDED_VIDEO_INTENT_SYSTEM)return {finishReason:'stop',content:JSON.stringify(resolved)};
  if(req.messages[0].content===CREATIVE_VIDEO_ALIGNMENT_SYSTEM)throw Error('核对服务暂不可用');
  return {finishReason:'stop',content:JSON.stringify(outline)};
 });
 await expect(planGuidedVideo({complete} as any,input)).rejects.toThrow('核对服务暂不可用');
 expect(complete).toHaveBeenCalledTimes(3);
});
it('先统一最新目标，生成和核对使用同一简报，不让旧目标重新成为需求',async()=>{
 const requests:any[]=[];
 const complete=vi.fn(async(req:any)=>{
  requests.push(req);
  return {finishReason:'stop',content:JSON.stringify(req.messages[0].content===GUIDED_VIDEO_INTENT_SYSTEM?resolved:req.messages[0].content===CREATIVE_VIDEO_ALIGNMENT_SYSTEM?{matches:true,issues:[]}:outline)};
 });
 await planGuidedVideo({complete} as any,{...input,guidance:{...guide,goal:'低头拍鞋和路面'} as any,feedback:'只复刻下方版本，自拍与主观混合'});
 const planning=JSON.parse(requests[1].messages[1].content),review=JSON.parse(requests[2].messages[1].content);
 expect(planning.creativeIntent).toEqual(resolved);expect(review.request.creativeIntent).toEqual(resolved);
 expect(review.request.cameraAdaptation).toEqual({requestedCamera:'mixed',referenceCameraEvidenceRequired:false});
 expect(JSON.stringify(planning)).not.toContain('低头拍鞋和路面');
 expect(review.request).not.toHaveProperty('guidance');expect(review.request).not.toHaveProperty('previous');
});
it('目标本身无法确定时停在澄清，不继续生成镜头',async()=>{
 const complete=vi.fn().mockResolvedValue({finishReason:'stop',content:JSON.stringify({...resolved,action:'clarify',question:'这次保留哪个版本？'})});
 await expect(planGuidedVideo({complete} as any,input)).rejects.toThrow('这次保留哪个版本');expect(complete).toHaveBeenCalledTimes(1);
});

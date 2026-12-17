import {it,expect,vi} from 'vitest';
import {emptyDirecting,parseProductionDirecting,assertDirectingShots,shotDesign,directingFrameSignature,latestDirecting} from './production-directing';
import {draftProductionDirecting} from '../../prompts/productionDirecting';
import {parseProductionBrief} from '../workflow/production-video';
const shot:any={id:'s1',start:0,end:5,purpose:'展示人物',camera:'external',framing:'中景',movement:'固定',initialState:'人物站定',action:'人物抬手',endState:'手停在肩旁',transition:{kind:'cut',explanation:'开场'},sound:{ambience:'',music:''}};
it('旧任务不需要人物资料；新资料随准备请求保留',()=>{
 const brief={intent:'人物抬手',duration:5,ratio:'9:16',audio:'silent',confirmedSpeech:[]};
 expect(()=>parseProductionBrief({...brief,duration:8,directing:{...emptyDirecting(),shots:[shot]}})).toThrow('总时长');
 expect(parseProductionBrief(brief).directing).toBeUndefined();
 expect(parseProductionBrief({...brief,directing:{...emptyDirecting(),shots:[shot]}}).directing?.shots).toEqual([shot]);
});
it('手工分镜不能被模型悄悄改动，字段顺序不影响一致性',()=>{
 const plan=parseProductionDirecting({...emptyDirecting(),shots:[shot]});
 expect(()=>assertDirectingShots(plan,{shots:[{...shotDesign(shot),referenceIds:[],render:{visual:'adapted'}}]} as any)).not.toThrow();
 expect(()=>assertDirectingShots(plan,{shots:[{...shot,action:'人物转身'}]} as any)).toThrow('第1镜');
});
it('连续镜头、重复编号及失效图片绑定可明确识别',()=>{
 expect(()=>parseProductionDirecting({...emptyDirecting(),shots:[shot,{...shot,id:'s2',start:5,end:10,transition:{kind:'continuous',explanation:'接续'}}]})).toThrow('开始状态');
 expect(()=>parseProductionDirecting({...emptyDirecting(),scenes:[{id:'s',setting:'',action:'',emotion:''},{id:'s',setting:'',action:'',emotion:''}]})).toThrow('编号');
 expect(directingFrameSignature(emptyDirecting(),shot,'9:16')).not.toBe(directingFrameSignature(emptyDirecting(),{...shot,action:'挥手'},'9:16'));
});
it('资料按档案与任务隔离，并忽略损坏记录',()=>{
 const assets:any=[{id:'foreign',profileId:'q',taskId:'t',tags:['production-directing'],body:JSON.stringify({plan:emptyDirecting()}),createdAt:3},{id:'bad',profileId:'p',taskId:'t',tags:['production-directing'],body:'bad',createdAt:2},{id:'own',profileId:'p',taskId:'t',tags:['production-directing'],body:JSON.stringify({plan:emptyDirecting()}),createdAt:1}];
 expect(latestDirecting(assets,'p','t')?.revision).toBe('own');expect(latestDirecting(assets,'p','other')).toBeNull();
});
it('模型剧本不能自行绑定图片，原有分镜与参考模式保持',async()=>{
 const original={...emptyDirecting(),mode:'reference' as const,shots:[shot]};
 const complete=vi.fn().mockResolvedValue({content:JSON.stringify({...emptyDirecting(),characters:[{id:'c',name:'人物',appearance:'待确认',wardrobe:'',voice:'',relationship:'',fixed:'',flexible:'',referenceAssetId:'fake'}]}),finishReason:'stop'});
 const result=await draftProductionDirecting({complete} as any,'保留参考动作',original);
 expect(result.mode).toBe('reference');expect(result.shots).toEqual([shot]);expect(result.characters[0].referenceAssetId).toBeUndefined();
 complete.mockResolvedValue({content:'{}',finishReason:'length'});await expect(draftProductionDirecting({complete} as any,'想法',original)).rejects.toThrow('原稿已保留');
});

it('已绑定场景的道具位置变动会更新首帧描述并让旧预览失效',async()=>{
 const {directingFramePrompt}=await import('../../prompts/productionDirecting');
 const plan=parseProductionDirecting({...emptyDirecting(),scenes:[{id:'desk',setting:'窗光从左侧照入',props:'手机平放于桌沿',action:'',emotion:''}],shots:[{...shot,sceneId:'desk'}]});
 const frame=plan.shots[0],before=directingFrameSignature(plan,frame,'16:9');
 expect(directingFramePrompt(plan,frame)).toContain('手机平放于桌沿');
 plan.scenes[0].props='手机在显示器旁';
 expect(directingFrameSignature(plan,frame,'16:9')).not.toBe(before);
 expect(directingFramePrompt(plan,frame)).toContain('手机在显示器旁');
 expect(()=>assertDirectingShots(plan,{shots:[{...frame,sceneId:undefined}]} as any)).toThrow('第1镜');
});

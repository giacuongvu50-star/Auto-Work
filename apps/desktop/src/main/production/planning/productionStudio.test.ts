import {beforeEach,it,expect,vi} from 'vitest';
import {emptyDirecting} from '@gravity/core';
const h=vi.hoisted(()=>({profile:'p',assets:[] as any[],handlers:new Map<string,Function>(),add:vi.fn()}));
vi.mock('electron',()=>({app:{getPath:()=>'/tmp'}}));
vi.mock('../../ipcSecurity',()=>({secureHandle:(name:string,fn:Function)=>h.handlers.set(name,fn)}));
vi.mock('../../sessionWork',()=>({assertSessionWork:()=>{},runSessionWork:(fn:Function)=>fn()}));
vi.mock('../../repo',()=>({getActiveProfileId:()=>h.profile,getPlanTask:async(id:string)=>({id,profileId:'p',format:'video_script'}),listAssets:async()=>h.assets,addAsset:h.add}));
vi.mock('../../agent/draftTaskGuard',()=>({draftTaskError:async()=>null}));
vi.mock('../../llmProvider',()=>({hasRealProvider:()=>false,NO_PROVIDER_MSG:'未配置模型',currentProvider:vi.fn()}));
import {registerProductionStudioIpc} from './productionStudio';
const frame=vi.fn(),call=(name:string,...args:any[])=>h.handlers.get('production-studio:'+name)!(null,...args);
beforeEach(()=>{vi.clearAllMocks();h.profile='p';h.assets=[];h.add.mockImplementation(async a=>{h.assets.push(a);return {inserted:true};});registerProductionStudioIpc(frame);});
it('版本保存持久化，过期版本不能覆盖，图片必须属于当前档案',async()=>{
 const first=await call('save','t',null,emptyDirecting());expect((await call('state','t')).record.revision).toBe(first.revision);
 await expect(call('save','t',null,{...emptyDirecting(),synopsis:'覆盖'})).rejects.toThrow('已更新');
 const c={id:'c',name:'小林',appearance:'',wardrobe:'',voice:'',relationship:'',fixed:'',flexible:'',referenceAssetId:'foreign'};
 h.assets.push({id:'foreign',profileId:'q',type:'image',filePath:'/tmp/p.jpg',tags:[]});
 await expect(call('save','t',first.revision,{...emptyDirecting(),characters:[c]})).rejects.toThrow('参考图');expect(h.add).toHaveBeenCalledOnce();
});
it('旧版或不存在的镜头不能触发图片服务；跨档案任务拒绝',async()=>{
 await expect(call('frame','t','old','shot','9:16')).rejects.toThrow('先保存');expect(frame).not.toHaveBeenCalled();
 h.profile='q';await expect(call('state','t')).rejects.toThrow('当前工作空间');
});
it('人物库复用保存独立快照，不替换其他任务人物',async()=>{
 const c={id:'original',name:'小林',appearance:'短发',wardrobe:'蓝衬衣',voice:'自然',relationship:'主角',fixed:'发型',flexible:'表情'};
 const saved=await call('character','t',c);expect(saved.id).not.toBe(c.id);expect((await call('state','t')).characters).toContainEqual(saved);expect(c.id).toBe('original');
});

it('关键帧绑定保存的镜头版本；占位结果不替换旧预览',async()=>{
 const shot={id:'s',start:0,end:5,purpose:'招手',camera:'external',framing:'中景',movement:'固定',initialState:'站定',action:'抬手',endState:'手举起',transition:{kind:'cut',explanation:'开场'},sound:{ambience:'',music:''}};
 const saved=await call('save','t',null,{...emptyDirecting(),shots:[shot]});
 frame.mockResolvedValueOnce({ok:true,assetId:'placeholder',placeholder:true});
 await expect(call('frame','t',saved.revision,'s','9:16')).rejects.toThrow('真实预览');
 expect((await call('state','t')).record.revision).toBe(saved.revision);
 frame.mockResolvedValueOnce({ok:true,assetId:'real'});
 const next=await call('frame','t',saved.revision,'s','9:16');
 expect(next.previews.s.assetId).toBe('real');expect(next.revision).not.toBe(saved.revision);
 expect(frame).toHaveBeenLastCalledWith(expect.objectContaining({taskId:'t',aspectRatio:'9:16'}),undefined);
});

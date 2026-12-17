import {expect,it} from 'vitest';
import {productionProgress,type ProductionWorkspace} from './production-workspace';
const workspace={enabled:true,preparation:{id:'p',status:'ready',version:'v',script:{shots:[{start:0,end:8}]}},jobs:[],assets:[]} as unknown as ProductionWorkspace;
it('ready script means trial next, not review or publishing',()=>{expect(productionProgress(workspace)).toMatchObject({step:'plan',complete:false});expect(productionProgress(workspace).detail).toContain('8 秒');});
it('unknown submission remains a recovery step even after a newer preparation',()=>{expect(productionProgress({...workspace,jobs:[{kind:'trial',status:'uncertain',version:'old'} as any]})).toMatchObject({step:'trial',title:'提交结果还需核对',complete:false});});
it('trial success is never complete and never authorizes final generation',()=>{expect(productionProgress({...workspace,jobs:[{kind:'trial',status:'succeeded',version:'v',delivered:true} as any]})).toMatchObject({step:'trial',complete:false});});
it('final requires successful delivery and a saved usable asset',()=>{
 const job={id:'j',kind:'final',status:'succeeded',version:'v',delivered:true} as any;
 expect(productionProgress({...workspace,jobs:[job]}).complete).toBe(false);
 expect(productionProgress({...workspace,jobs:[job],assets:[{filePath:'/final.mp4',tags:['production-job:j']} as any]}).complete).toBe(true);
 expect(productionProgress({...workspace,jobs:[job],assets:[{filePath:'/final.mp4',deletedAt:1,tags:['production-job:j']} as any]}).complete).toBe(false);
});
it('old finished versions do not complete the current plan',()=>{expect(productionProgress({...workspace,jobs:[{kind:'final',status:'succeeded',version:'old',delivered:true} as any]}).step).toBe('plan');});
it('没有方案时直接引导描述想法，不强制提供视频',()=>{
 expect(productionProgress({enabled:true,preparation:null,jobs:[]})).toMatchObject({step:'reference',title:'先说说想拍什么'});
});

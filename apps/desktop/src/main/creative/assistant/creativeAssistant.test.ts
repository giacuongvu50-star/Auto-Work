import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const h=vi.hoisted(()=>({dir:'',profile:'p',handlers:new Map<string,Function>(),assets:[] as any[],guidance:undefined as any,recommend:vi.fn(),analyze:vi.fn(),render:vi.fn(),download:vi.fn()}));
vi.mock('electron',()=>({app:{getPath:()=>h.dir}}));
vi.mock('../../workspace/guidance/workbenchGuide',()=>({setGuideCreativeReader:vi.fn()}));
vi.mock('../../ipcSecurity',()=>({secureHandle:(n:string,f:Function)=>h.handlers.set(n,f)}));
vi.mock('../../repo',()=>({getActiveProfileId:()=>h.profile,getPlanTask:async()=>({id:'t',topic:'PPT案例',channel:'xiaohongshu',format:'note'}),listAssets:async()=>h.assets}));
vi.mock('../../agent/draftTaskGuard',()=>({draftTaskError:async()=>null}));
vi.mock('../../llmProvider',()=>({currentProvider:()=>({}),hasRealProvider:()=>true}));
vi.mock('../../secrets',()=>({getMiniMaxKey:()=> 'test-only'}));
vi.mock('../../events',()=>({emitToRenderer:vi.fn()}));
vi.mock('../../assets/library/assetOpen',()=>({checkedAssetPath:async(_root:string,path:string)=>path}));
vi.mock('../../media/reference/referenceCreative',()=>({taskImageBrief:async()=>undefined,analyzeCreative:h.analyze,fetchReferenceCreative:h.download,renderCreative:h.render,readCreativeGuidance:()=>h.guidance}));
vi.mock('@gravity/core',async importOriginal=>({...await importOriginal<any>(),recommendCreativeInputs:h.recommend}));
import {registerCreativeAssistantIpc} from './creativeAssistant';
const call=(name:string,...args:unknown[])=>h.handlers.get('creative:'+name)!(null,...args);
beforeEach(()=>{vi.clearAllMocks();h.guidance=undefined;h.profile='p';h.dir=mkdtempSync(join(tmpdir(),'creative-assistant-'));const file=join(h.dir,'own.png');writeFileSync(file,'test-media');h.assets=[{id:'o',taskId:'t',title:'自己的截图',type:'screenshot',source:'user',filePath:file,createdAt:1},{id:'r',title:'参考',type:'image',source:'reference',filePath:file,createdAt:1}];h.recommend.mockResolvedValue({query:'PPT产品演示',referenceId:'r',materialIds:['o'],reason:'实际证据'});h.analyze.mockResolvedValue({id:'brief_d',kind:'image',taskId:'t',referenceId:'r',materialIds:['o']});registerCreativeAssistantIpc();});
afterEach(()=>rmSync(h.dir,{recursive:true,force:true}));
async function settled(){await vi.waitFor(async()=>{const jobs=await call('jobs','t','image');expect(jobs.some((j:any)=>['queued','running'].includes(j.state))).toBe(false);});return (await call('jobs','t','image')).at(-1);}
it('自动准备只拆解不生成，队列保留所选素材检查点',async()=>{await call('start','t','image','prepare');const job=await settled();expect(job.state).toBe('succeeded');expect(h.analyze).toHaveBeenCalledWith('t','image',undefined,['o'],undefined,'实际证据',null,undefined,expect.any(Function));expect(h.render).not.toHaveBeenCalled();expect(job.pages[0].input.selection.materialIds).toEqual(['o']);});
it('拆解失败后继续从检查点恢复，不重复推荐或重新找参考',async()=>{h.analyze.mockRejectedValueOnce(Error('暂时不可用'));await call('start','t','image','prepare');const failed=await settled();expect(failed.state).toBe('paused');await call('resume','t','image',failed.id);expect((await settled()).state).toBe('succeeded');expect(h.recommend).toHaveBeenCalledTimes(1);expect(h.analyze).toHaveBeenCalledTimes(2);expect(h.download).not.toHaveBeenCalled();});
it('没有自有素材时先阻断，不请求搜索或模型',async()=>{h.assets=[];await call('start','t','image','prepare');const job=await settled();expect(job.pages[0].result.error).toContain('还缺自己的素材');expect(h.recommend).not.toHaveBeenCalled();});
it('档案切换不能读取或恢复原档案任务',async()=>{await call('start','t','image','prepare');const job=await settled();h.profile='other';expect(await call('jobs','t','image')).toEqual([]);await expect(call('resume','t','image',job.id)).rejects.toThrow('不属于');});

it('恢复任务固定原榜单依据，不随新选择悄悄换题',async()=>{
 const evidence={snapshot:{id:'hot_first',platform:'xiaohongshu',expiresAt:Date.now()+7200000},item:{id:'topic_first',kind:'topic',title:'第一个话题'}};
 h.assets.push({id:'choice',taskId:'t',tags:['creative-hot-selection','image'],createdAt:Date.now(),body:JSON.stringify(evidence)});
 h.analyze.mockRejectedValueOnce(Error('暂时不可用'));
 await call('start','t','image','prepare');const job=await settled();expect(job.state).toBe('paused');
 h.assets.push({id:'cancel',taskId:'t',tags:['creative-hot-selection','image'],createdAt:Date.now()+1,body:'null'});
 await call('resume','t','image',job.id);expect((await settled()).state).toBe('succeeded');
 expect(h.analyze.mock.calls[1][6]).toEqual(evidence);expect(h.recommend).toHaveBeenCalledTimes(1);
});

const guided={purpose:'account',platform:'xiaohongshu',background:'做饭',audience:'',goal:'记录',resources:'照片',presence:'hands',direction:'record',effect:'result',preferences:''};
it('未选参考也能准备自主方案，不搜索或下载参考',async()=>{h.guidance=guided;await call('start','t','image','prepare');const job=await settled();expect(job.state).toBe('succeeded');expect(job.pages[0].input.mode).toBe('original');expect(h.recommend.mock.calls[0][1]).toMatchObject({mode:'original',references:[]});expect(h.analyze.mock.calls[0][2]).toBeUndefined();expect(h.download).not.toHaveBeenCalled();});
it('选择原作品读取失败不会自动换成模型推荐的另一个参考',async()=>{
 h.guidance=guided;const choice={setId:'s',guidance:guided,topic:'PPT案例',borrow:'visual',advice:{work:{id:'chosen',url:'https://www.xiaohongshu.com/explore/abcdef1234567890abcdef12',title:'用户选择'},fit:'匹配'}};
 h.assets.push({id:'work_choice',taskId:'t',tags:['creative-work-choice','image'],createdAt:Date.now(),body:JSON.stringify(choice)});
 h.download.mockRejectedValueOnce(Error('无法读取原文件'));await call('start','t','image','prepare');expect((await settled()).state).toBe('paused');expect(h.analyze).not.toHaveBeenCalled();
 h.download.mockResolvedValueOnce('chosen_ref');await call('resume','t','image',(await call('jobs','t','image')).at(-1).id);expect((await settled()).state).toBe('succeeded');expect(h.analyze.mock.calls[0][2]).toBe('chosen_ref');expect(h.analyze.mock.calls[0][7]).toEqual(choice);
});

it('明确关联后仅把所选素材交给推荐，取消全部不回退到全库',async()=>{
 h.assets.push({...h.assets[0],id:'unselected',title:'未选择'}, {id:'sel',taskId:'t',tags:['creative-material-selection:image'],createdAt:10,body:'["o"]'});
 await call('start','t','image','prepare');expect((await settled()).state).toBe('succeeded');
 expect(h.recommend.mock.calls[0][1].materials.map((a:any)=>a.id)).toEqual(['o']);
 h.assets.push({id:'clear',taskId:'t',tags:['creative-material-selection:image'],createdAt:11,body:'[]'});
 await call('start','t','image','prepare');expect((await settled()).pages[0].result.error).toContain('还缺自己的素材');
 expect(h.recommend).toHaveBeenCalledTimes(1);
});

it('未关联的素材库文件不会自动混入当前任务',async()=>{
 delete h.assets[0].taskId;
 await call('start','t','image','prepare');expect((await settled()).pages[0].result.error).toContain('还缺自己的素材');
 expect(h.recommend).not.toHaveBeenCalled();
});

it.each([false,true])('完整素材池参与推荐，超出第六份的素材可被采用（显式关联：%s）',async(explicit)=>{
 const pool=Array.from({length:12},(_,i)=>({...h.assets[0],id:`m${i}`,title:`素材 ${i+1}`}));
 h.assets=[...pool,h.assets[1]];
 if(explicit)h.assets.push({id:'selection',taskId:'t',tags:['creative-material-selection:image'],createdAt:10,body:JSON.stringify({media:pool.map(a=>a.id),documents:[]})});
 h.recommend.mockResolvedValue({query:'PPT产品演示',referenceId:'r',materialIds:['m11','m6'],reason:'选择后半部分的相关素材'});
 await call('start','t','image','prepare');expect((await settled()).state).toBe('succeeded');
 expect(h.recommend.mock.calls[0][1].materials.map((a:any)=>a.id)).toEqual(pool.map(a=>a.id));
 expect(h.analyze.mock.calls[0][3]).toEqual(['m6','m11']);
});

it('失败阶段和具体原因持久化，恢复仍复用素材选择',async()=>{
 h.analyze.mockImplementationOnce(async(...args:any[])=>{
  args[8]('素材分析已完成，正在整理制作方案');
  throw Error('方案整理未完成：第1个画面的辅助文案超过52字。已尝试自动修正一次，请稍后重试');
 });
 await call('start','t','image','prepare');const job=await settled();
 expect(job.state).toBe('paused');expect(job.pages[0].stage).toBe('素材分析已完成，正在整理制作方案');
 expect(job.message).toContain('辅助文案超过52字');
 const stored=JSON.parse(readFileSync(join(h.dir,'creative-jobs.json'),'utf8')).find((j:any)=>j.id===job.id);
 expect(stored.pages[0].result.error).toBe(job.message);
 await call('resume','t','image',job.id);expect((await settled()).state).toBe('succeeded');expect(h.recommend).toHaveBeenCalledOnce();
});

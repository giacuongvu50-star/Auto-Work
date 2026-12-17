import {expect,it} from 'vitest';
import {trialRevisionSuggestions} from './trialRevisionSuggestions';
const prep=(product=true):any=>({version:'v',brief:{intent:product?'展示陶杯':'纸片动画',revisions:[],audio:'native',confirmedSpeech:[]},script:{requirements:[product?'保持杯口形状':'保持纸片角色外形'],checks:[{requirement:0,shotIds:['s1']}],shots:[{id:'s1',start:0,end:5,initialState:'静止',action:product?'陶杯顺时针旋转':'纸片小鸟振翅',endState:'停住',framing:product?'杯身特写':'纸片舞台全景',movement:'缓慢推进',sound:{ambience:'轻微摩擦',music:'轻音乐'}}]}});
const job=(items:any[]=[]):any=>({kind:'trial',version:'v',artifact:{sha256:'current'},review:{artifactHash:'current',report:{items}}});
it('不同项目沿用各自要求和首镜，不注入肤质、无配乐或人物行为',()=>{
 const product=JSON.stringify(trialRevisionSuggestions(prep(),job())),animation=JSON.stringify(trialRevisionSuggestions(prep(false),job()));
 expect(product).toContain('保持杯口形状');expect(product).toContain('陶杯顺时针旋转');expect(product).toContain('轻音乐');
 expect(animation).toContain('纸片小鸟振翅');expect(animation).not.toContain('陶杯');
 for(const value of [product,animation]){expect(value).not.toContain('肤质');expect(value).not.toContain('去掉配乐');}
});
it('只从本次试片实际覆盖镜头的明确差异提取建议，不带入旧视频或不确定猜测',()=>{
 const items=[{shotId:'s1',aspect:'action',time:2,verdict:'different',evidence:'杯子逆时针转',repair:'改为顺时针转杯'},
 {shotId:'s2',aspect:'camera',time:7,verdict:'different',evidence:'别的镜头',repair:'切近景'},
 {shotId:'s1',aspect:'audio',time:2,verdict:'uncertain',evidence:'听不清',repair:'加旁白'}];
 const result=trialRevisionSuggestions(prep(),job(items));expect(result[0]).toMatchObject({detail:'改为顺时针转杯',source:'自动核对发现：杯子逆时针转'});
 expect(result[0].label).toContain('2 秒');expect(JSON.stringify(result)).not.toContain('切近景');expect(JSON.stringify(result)).not.toContain('加旁白');
 const old=job(items);old.review.artifactHash='old';expect(JSON.stringify(trialRevisionSuggestions(prep(),old))).not.toContain('改为顺时针转杯');
 old.version='old';expect(trialRevisionSuggestions(prep(),old)).toEqual([]);
});
it('最近用户修改和已确认台词进入本次建议，空资料不编造选项',()=>{
 const p=prep();p.brief.revisions=['改用红色杯子'];p.brief.confirmedSpeech=[{shot:0,text:'手工制作'}];
 const result=JSON.stringify(trialRevisionSuggestions(p,job()));expect(result).toContain('改用红色杯子');expect(result).toContain('手工制作');
 expect(trialRevisionSuggestions(null,job())).toEqual([]);
});

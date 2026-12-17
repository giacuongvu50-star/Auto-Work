import {it,expect,vi} from 'vitest';
import {creativeWorkspace} from '../creative/workspace/creative-workspace';
import {planReferenceCreative} from './referenceCreative';
const workspace={kind:'product' as const,name:'钳多多 GoldClaw',problem:'用日常语言处理文稿',notes:'截图没有证明具体产品操作'};
const guidance={purpose:'product' as const,platform:'xiaohongshu' as const,background:'产品场景介绍',audience:'大学生',goal:'理解产品用途',resources:'方案示例图',presence:'hands' as const,direction:'demonstrate' as const,effect:'result' as const,preferences:''};
const analysis={hook:'方案示例',composition:'文档截图',rhythm:'标题与段落',selling:'内容结构',evidence:['示例项目阶段计划'],limits:'未看到产品名称或操作界面',palette:'light' as const};
const input={workspace,guidance,kind:'image' as const,topic:'案例',materials:[{id:'own',title:'示例图',analysis}]};
const plan={title:'计划书太乱，先理清想表达什么',body:'钳多多 GoldClaw 面向不会部署工具的用户，用日常语言提出整理需求。图中是方案示例，不是操作实测；可先了解产品怎样处理自己的文稿。',palette:'light',layout:'hero',shots:[{assetId:'own',durationSec:4,heading:'钳多多 GoldClaw',caption:'把整理需求说清楚｜方案示例',narration:'',reason:'产品名作为文案，不冒充截图里的界面'}]};
const provider=(reply:unknown)=>({complete:vi.fn().mockResolvedValue({content:JSON.stringify(reply)})}) as any;
it.each(['拾旧项目的阶段安排','怎样排一页路演','先梳理结构，再压缩文案'])('产品推广不能退成通用教程：%s',async body=>{
 const p=provider({...plan,body});await expect(planReferenceCreative(p,input)).rejects.toThrow('产品推广配文遗漏');expect(p.complete).toHaveBeenCalledTimes(2);
});
it.each(['项目三阶段','看这张方案截图'])('只有配文提到品牌、画面遗漏推广对象会进入一次修正：%s',async heading=>{
 const p=provider({...plan,shots:[{...plan.shots[0],heading,caption:'按阶段拆解'}]});await expect(planReferenceCreative(p,input)).rejects.toThrow('画面未交代推广对象');
});
it.each(['image','video'] as const)('产品介绍和示例证据可以共存，无需虚构操作：%s',async kind=>{
 const result={...plan,shots:kind==='video'?Array.from({length:3},()=>({...plan.shots[0],narration:'这是内容示例，可以了解产品的适用场景。'})):plan.shots};
 const p=provider(result);await expect(planReferenceCreative(p,{...input,kind})).resolves.toMatchObject({body:plan.body});
 expect(p.complete.mock.calls[0][0].messages[0].content).toContain('示例项目名称不是推广对象');
});
it.each(['account',undefined] as const)('明确的个人内容不强加品牌：%s',async purpose=>{
 const personal={...plan,body:'自己的创业记录',shots:[{...plan.shots[0],heading:'我的项目',caption:'记录真实过程'}]};
 await expect(planReferenceCreative(provider(personal),{...input,guidance:purpose?{...guidance,purpose,direction:'record'}:undefined})).resolves.toMatchObject({body:personal.body});
});
it('遗漏品牌可在原素材范围修正一次，不替换事实或素材',async()=>{
 const complete=vi.fn().mockResolvedValueOnce({content:JSON.stringify({...plan,body:'只有示例项目'})}).mockResolvedValueOnce({content:JSON.stringify(plan)});
 await expect(planReferenceCreative({complete} as any,input)).resolves.toMatchObject({body:plan.body});
 expect(JSON.parse(complete.mock.calls[1][0].messages[1].content).workspace).toEqual(workspace);
});
it('工作空间输入只选必要字段并限制长度，不把账户元数据交给模型',()=>{
 const value=creativeWorkspace({id:'p',kind:'product',name:'产品',problem:'问题',notes:'字'.repeat(6000),unknownSecret:'不要传递'} as any);
 expect(value!.notes).toHaveLength(4000);expect(JSON.stringify(value)).not.toContain('unknownSecret');expect(value).not.toHaveProperty('id');
});

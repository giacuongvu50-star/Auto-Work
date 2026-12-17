import {describe,it,expect} from 'vitest';
import {DEFAULT_REPLICA_OPTIONS,parseReplicaOptions,parseReplicaOutline,reviseReplica,replicaShotIdentity,replicaShotPrompt,parseReplicaDifferences,type ReplicaPlan} from './reference-replica';
const observed={picture:'桌上咖啡杯',action:'手拿起杯子',camera:'固定机位',speech:'早上好',sound:'环境声',uncertainty:''};
const target={picture:'换成自己的白杯',action:'从桌上拿起',camera:'固定机位',dialogue:'早上好',sound:'保留环境声',subtitle:''};
export const outline=()=>({summary:'拿起杯子再展示细节',continuity:'同一只白杯',shots:[{id:'s1',start:0,end:3,title:'拿杯',observed:{...observed},target:{...target}},{id:'s2',start:3,end:6,title:'细节',observed:{...observed},target:{...target}}]});
export const planFixture=():ReplicaPlan=>({...outline(),id:'p1',taskId:'t',topic:'咖啡',referenceId:'ref',sourceHash:'hash',duration:6,options:structuredClone(DEFAULT_REPLICA_OPTIONS),analysis:{kind:'audio-video',model:'gemini-3.8-flash',fps:4,hasAudio:true},createdAt:1});
describe('复刻时间轴与修改契约',()=>{
 it('接受完整时间轴，拒绝空洞、重叠、非有限时间、越界和过长镜头',()=>{expect(parseReplicaOutline(outline(),6).shots).toHaveLength(2);for(const mutate of [(o:ReturnType<typeof outline>)=>o.shots[1]!.start=3.2,(o:ReturnType<typeof outline>)=>o.shots[1]!.start=2.9,(o:ReturnType<typeof outline>)=>o.shots[0]!.end=NaN,(o:ReturnType<typeof outline>)=>o.shots[1]!.end=7]){const o=outline();mutate(o);expect(()=>parseReplicaOutline(o,6)).toThrow();}});
 it('拒绝重复编号与少覆盖最后一段',()=>{const o=outline();o.shots[1]!.id='s1';expect(()=>parseReplicaOutline(o,6)).toThrow();o.shots[1]!.id='s2';o.shots[1]!.end=5.8;expect(()=>parseReplicaOutline(o,6)).toThrow();});
 it('原画面模式不允许虚假替换人物或生成声音',()=>{expect(()=>parseReplicaOptions({...DEFAULT_REPLICA_OPTIONS,mode:'edit',subject:'换人'})).toThrow('替换');expect(()=>parseReplicaOptions({...DEFAULT_REPLICA_OPTIONS,mode:'edit',audio:'generated'})).toThrow();});
 it('只修改选中镜头，不允许改写原片观察或偷偷改时间',()=>{const plan=planFixture(),edit=structuredClone(plan);edit.shots[0]!.target.action='慢慢拿起';edit.shots[0]!.observed.speech='伪造对白';edit.shots[0]!.start=2;const next={...plan,...reviseReplica(plan,edit)};expect(next.shots[0]!.observed.speech).toBe('早上好');expect(next.shots[0]!.start).toBe(0);expect(replicaShotIdentity(next,next.shots[1]!)).toBe(replicaShotIdentity(plan,plan.shots[1]!));expect(replicaShotIdentity(next,next.shots[0]!)).not.toBe(replicaShotIdentity(plan,plan.shots[0]!));});
 it('修改全局主体使所有镜头失效，声音策略准确进入提示词',()=>{const plan=planFixture(),before=replicaShotIdentity(plan,plan.shots[0]!);plan.options.subject='新产品';expect(replicaShotIdentity(plan,plan.shots[0]!)).not.toBe(before);expect(replicaShotPrompt(plan,plan.shots[0]!)).toContain('后期处理');plan.options.audio='generated';expect(replicaShotPrompt(plan,plan.shots[0]!)).toContain('准确对白：早上好');});
 it('差异需要四项真实时间依据，不接受相似度替代',()=>{const items=['picture','action','camera','audio'].map(aspect=>({aspect,verdict:'uncertain',time:1,evidence:'无法确认',suggestion:''}));expect(parseReplicaDifferences({items},3)).toHaveLength(4);items[1]!.time=4;expect(()=>parseReplicaDifferences({items},3)).toThrow();});
});

it('校准一个切点只更新两侧镜头的制作范围，保留其余镜头成果', () => {
  const plan = planFixture();
  plan.duration = 24;
  plan.shots = [0, 10, 15, 21].map((start,i) => ({
    ...plan.shots[0]!, id: 's'+i, start, end: [10,15,21,24][i]!,
  }));
  const edit = {...plan, cuts: [10, 16, 21]};
  const revised = {...plan, ...reviseReplica(plan, edit)};
  expect(revised.shots.map(s=>[s.start,s.end])).toEqual([[0,10],[10,16],[16,21],[21,24]]);
  expect(revised.shots.map((s,i)=>replicaShotIdentity(revised,s)===replicaShotIdentity(plan,plan.shots[i]!))).toEqual([true,false,false,true]);
  expect(replicaShotPrompt(revised,revised.shots[2]!)).toContain('5.00 秒');
  for (const cuts of [[10,10.1,21],[10,9,21],[16,18,21],[NaN,16,21],[10,16]]) {
    expect(()=>reviseReplica(plan,{...edit,cuts})).toThrow();
  }
});

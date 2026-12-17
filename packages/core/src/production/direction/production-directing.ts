import type { Asset } from '../../types';
import type { ProductionScript, ProductionShot } from '../workflow/production-video';
export interface ProductionCharacter {id:string;name:string;appearance:string;wardrobe:string;voice:string;relationship:string;fixed:string;flexible:string;referenceAssetId?:string}
export type ShotDesign=Pick<ProductionShot,'id'|'sceneId'|'start'|'end'|'purpose'|'camera'|'framing'|'movement'|'initialState'|'action'|'endState'|'transition'|'sound'|'endCamera'>;
export interface ProductionDirecting {mode:'original'|'factual'|'reference';synopsis:string;scenes:{id:string;setting:string;props?:string;action:string;emotion:string}[];characters:ProductionCharacter[];shots:ShotDesign[]}
export interface DirectingRecord {revision:string;plan:ProductionDirecting;previews:Record<string,{assetId:string;signature:string}>}
export const emptyDirecting=():ProductionDirecting=>({mode:'original',synopsis:'',scenes:[],characters:[],shots:[]});
const obj=(v:unknown):Record<string,any>=>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('人物或剧本格式无效');return v;};
const txt=(v:unknown,max=1200,required=false):string=>{if(typeof v!=='string'||v.length>max||required&&!v.trim())throw Error('请补齐名称或精简过长的描述');return v.trim();};
const list=(v:unknown,max:number):any[]=>{if(!Array.isArray(v)||v.length>max)throw Error('人物、场景或镜头数量超出限制');return v;};
export function parseProductionCharacter(value:unknown):ProductionCharacter {const c=obj(value);return {id:txt(c.id,80,true),name:txt(c.name,80,true),appearance:txt(c.appearance),wardrobe:txt(c.wardrobe),voice:txt(c.voice),relationship:txt(c.relationship),fixed:txt(c.fixed),flexible:txt(c.flexible),...(c.referenceAssetId?{referenceAssetId:txt(c.referenceAssetId,200,true)}:{})};}
export function shotDesign(s:ProductionShot):ShotDesign {const {id,sceneId,start,end,purpose,camera,endCamera,framing,movement,initialState,action,endState,transition,sound}=s;return {id,...(sceneId?{sceneId}:{}),start,end,purpose,camera,...(endCamera?{endCamera}:{}),framing,movement,initialState,action,endState,transition:{...transition},sound:{...sound}};}
export function parseProductionDirecting(value:unknown):ProductionDirecting {
 const v=obj(value);if(JSON.stringify(value).length>60000||!['original','factual','reference'].includes(v.mode))throw Error('剧本类型或长度无效');
 const characters=list(v.characters,6).map(parseProductionCharacter);
 const scenes=list(v.scenes,12).map(s=>({id:txt(s.id,80,true),setting:txt(s.setting),...(s.props?{props:txt(s.props)}:{}),action:txt(s.action),emotion:txt(s.emotion,400)}));
 const shots:ShotDesign[]=list(v.shots,12).map(s=>{
  if(!Number.isInteger(s.start)||!Number.isInteger(s.end)||s.start<0||s.end>120||s.end-s.start<4||s.end-s.start>15)throw Error('单镜须为4至15整秒，完整片段不超过120秒');
  if(!['selfie','pov','external'].includes(s.camera)||s.endCamera&&!['selfie','pov','external'].includes(s.endCamera)||!['cut','continuous'].includes(s.transition?.kind))throw Error('镜头视角或衔接方式无效');
  if(s.sceneId!=null&&!scenes.some(scene=>scene.id===s.sceneId))throw Error('分镜引用了不存在的场景');
  return {id:txt(s.id,80,true),...(s.sceneId?{sceneId:s.sceneId}:{}),start:s.start,end:s.end,camera:s.camera,...(s.endCamera?{endCamera:s.endCamera}:{}),purpose:txt(s.purpose,400,true),framing:txt(s.framing,400,true),movement:txt(s.movement,400,true),initialState:txt(s.initialState,1200,true),action:txt(s.action,1200,true),endState:txt(s.endState,1200,true),transition:{kind:s.transition.kind,explanation:txt(s.transition.explanation,800,true)},sound:{ambience:txt(s.sound?.ambience,600),music:txt(s.sound?.music,600)}};
 });
 for(const rows of [characters,scenes,shots])if(new Set(rows.map(r=>r.id)).size!==rows.length)throw Error('人物、场景或镜头编号重复');
 for(const [i,s] of shots.entries()){if(s.start!==(i?shots[i-1].end:0))throw Error('镜头时间线有遗漏或重叠');if(i&&s.transition.kind==='continuous'&&s.initialState!==shots[i-1].endState)throw Error(`第${i+1}镜的开始状态需与前镜结束状态一致，或明确使用切镜`);}
 return {mode:v.mode,synopsis:txt(v.synopsis,4000),characters,scenes,shots};
}
export function assertDirectingShots(plan:ProductionDirecting|undefined,script:ProductionScript){
 if(!plan?.shots.length)return;
 if(plan.shots.length!==script.shots.length)throw Error('已编辑的镜头数量被改变');
 for(const [i,s] of plan.shots.entries())if(JSON.stringify(shotDesign(s as ProductionShot))!==JSON.stringify(shotDesign(script.shots[i])))throw Error(`第${i+1}镜没有保留已编辑的分镜，请只适配模型提示词及验收项`);
}
export function directingFrameSignature(plan:ProductionDirecting,shot:ShotDesign,ratio:string):string {const scene=plan.scenes.find(scene=>scene.id===shot.sceneId);return JSON.stringify({characters:plan.characters,shot,ratio,setting:scene?.setting,props:scene?.props});}
export function latestDirecting(assets:Asset[],profileId:string,taskId:string):DirectingRecord|null {
 for(const a of assets.filter(a=>a.profileId===profileId&&a.taskId===taskId&&!a.deletedAt&&a.tags.includes('production-directing')).sort((a,b)=>b.createdAt-a.createdAt||b.id.localeCompare(a.id))){try{const v=JSON.parse(a.body??'');return {revision:a.id,plan:parseProductionDirecting(v.plan),previews:Object.fromEntries(Object.entries(v.previews??{}).filter((entry):entry is [string,{assetId:string;signature:string}]=>{const p=entry[1] as any;return p&&typeof p.assetId==='string'&&typeof p.signature==='string';}))};}catch{}}
 return null;
}

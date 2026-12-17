import IndependentCreationPage from './IndependentCreationPage';
import { Plus, PenLine, Image, Film, Clapperboard, ArrowLeft, Workflow } from 'lucide-react';
import type { PlanTask } from '@gravity/core';
import NewPlanTaskForm from '../plan/NewPlanTaskForm';
import './creation-tools.css';

export const creationChoices = { task: '新建任务', copy: '写文案', image: '生成图片', video: '生成视频', script: '视频脚本' } as const;
const choiceHints: Record<CreationMode, string> = {
  task: '快速新建一条单篇内容任务',
  copy: '单篇图文笔记或长文快速起草',
  image: '快速生成单张封面或配图',
  video: '快速生成单段短视频',
  script: '先写口播或分镜脚本文案',
};
export type CreationMode = keyof typeof creationChoices;
const choiceIcons = { task: Plus, copy: PenLine, image: Image, video: Film, script: Clapperboard };
export default function CreationTools({ onOpen, onOpenCanvas }: { onOpen:(mode:CreationMode)=>void; onOpenCanvas?: ()=>void }) {
 return <nav className="creation-tools creation-tools-actions" aria-label="创作工具">{Object.entries(creationChoices).map(([id,label])=>{const Icon=choiceIcons[id as CreationMode];return <button key={id} className={`creation-action creation-action-${id}`} type="button" title={choiceHints[id as CreationMode]} onClick={()=>onOpen(id as CreationMode)}><Icon size={17} aria-hidden="true"/>{label}</button>;})}{onOpenCanvas && <button className="creation-action creation-action-canvas" type="button" title="多镜连贯短片、AI 导演编排与离线剪辑" onClick={onOpenCanvas}><Workflow size={17} aria-hidden="true"/>创作画布</button>}<span>单篇快出直接点上方工具，多镜短片进创作画布</span></nav>;
}
export function CreationToolPage(props: {profileId:string;initialMode:CreationMode;active:boolean;onBack:()=>void;onCreated:(task:PlanTask)=>void;onAssets?:()=>void;onOpenSettings?:()=>void}) {
 if(props.initialMode==='copy'||props.initialMode==='image'||props.initialMode==='video'||props.initialMode==='script')return <IndependentCreationPage profileId={props.profileId} mode={props.initialMode} active={props.active} onBack={props.onBack} onAssets={props.onAssets} onOpenSettings={props.onOpenSettings}/>;
 if(props.initialMode==='task')return <section className="creation-page" hidden={!props.active}><PageHeading title="新建任务" onBack={props.onBack}/><NewPlanTaskForm onCancel={props.onBack} onCreated={props.onCreated}/></section>;
}
function PageHeading({title,onBack}:{title:string;onBack:()=>void}) {
 return <header className="creation-page-heading"><button type="button" onClick={onBack}><ArrowLeft size={17} aria-hidden="true"/>返回工作台</button><h1>{title}</h1></header>;
}

'use client';
import {useState} from 'react';
import Link from 'next/link';
import {ArrowDown, ArrowRight, Clapperboard, FileText, GalleryVerticalEnd, Images, ListVideo, SlidersHorizontal} from 'lucide-react';
import styles from './ContentProductionFlow.module.css';

type EditorNode = 'prepared'|'references'|'image'|'shots'|'video'|'delivery';
type Stage = {
  title:string; owner:string; input:string; action:string; output:string;
  controls?: Partial<Record<EditorNode,string>>;
  requests?:boolean;
};

const steps = {
  brief:{title:'选题与建任务',owner:'Gravity · 创作工作台',input:'用户想法、热点选题或已有计划',
    action:'确定内容主题、目标平台和创作形式。创建任务时绑定当时生效的 Vedmax 工作流版本。',output:'带有主题和创作目标的内容任务'},
  sources:{title:'整理参考与素材',owner:'Gravity · 任务参考',input:'原始想法、参考作品、截图或自有素材',
    action:'用户选择本次作品要借鉴的内容，并补充自己的素材。用于生成的参考图或视频在制作时选择。',output:'与本次任务关联的参考资料'},
  copy:{title:'撰写与修改文案',owner:'Gravity · 文案工作区',input:'任务目标、参考资料和目标平台',
    action:'生成标题与正文，用户可修改原稿、比较方案，并选定继续制作的版本。',output:'选定版本的标题、正文和配图需求'},
  script:{title:'准备脚本与分镜',owner:'Gravity · 视频制作',input:'视频想法或已有脚本，可附参考片段',
    action:'整理人物、画面、时长和声音要求，核对逐镜安排。修改台词或创作要求后，先更新方案再制作试片。',output:'用户核对过的分镜方案'},
  image:{title:'生成封面与插图',owner:'Gravity → Vedmax',input:'封面或插图描述、画幅、可选人物参考图',
    action:'Gravity 按任务版本组装提示词和模型参数，Vedmax 生成图片。用户可选择合适的图片用于正文。',output:'保存到素材库的图片，可用于封面或插图',
    controls:{prepared:'提示词组装',image:'图片生成参数',delivery:'查看入库条件'}},
  trial:{title:'生成并核对试片',owner:'Gravity · 服务端视频向导',input:'已确认的分镜版本与生成参数',
    action:'用户提交首镜试片，接收后播放并核对画面、声音和审核结果。需要调整时可返回修改方案，再看新版试片。',output:'待用户确认的首镜试片',requests:true},
  final:{title:'制作完整片段',owner:'Gravity · 服务端视频向导',input:'用户已确认的试片及对应方案版本',
    action:'用户确认试片后提交完整片段，完成后接收到任务素材。需要修订时可针对镜头返修，并保留已有成片版本。',output:'可播放、可用于发布的完整视频',requests:true},
  shotPlan:{title:'编排逐镜请求',owner:'Gravity → Vedmax',input:'各镜脚本、人物或风格图、可选参考视频',
    action:'桌面生成队列按镜头拆分请求。任务版本决定提示词来源、参考素材映射，以及后续镜头是否引用上一镜尾帧。',output:'每镜独立的模型请求',
    controls:{prepared:'提示词组装',references:'参考素材映射',shots:'分镜编排'}},
  render:{title:'生成并保存镜头',owner:'Vedmax → Gravity',input:'逐镜请求、模型和用户选定的生成参数',
    action:'提交生成后按任务编号查询结果，下载完成的片段并关联回任务。在同一内容任务中重试或继续下一镜，沿用原工作流版本。',output:'任务素材中的分镜视频',
    controls:{video:'视频生成参数',delivery:'查看入库条件'}},
  materialPlan:{title:'确认素材制作单',owner:'Gravity · 自有素材制作',input:'用户选定的照片、截图或录屏，以及作品的创作要求',
    action:'按画面整理素材顺序、标题和说明。图文可核对张数与封面，视频可核对镜头使用的原始素材。',output:'用户选定的制作方案'},
  compose:{title:'排版或剪辑素材',owner:'Gravity · 自有素材制作',input:'已确认的制作单和原始素材',
    action:'图文逐页排版并预览；视频按方案编排画面，需要旁白时合成配音。制作完成后由用户查看成品并核对效果。',output:'排版后的图片组或剪辑完成的视频'},
  review:{title:'核对待发布内容',owner:'Gravity · 任务审核',input:'已选文案，以及本次采用的图片或视频',
    action:'用户核对事实、数字和隐私信息，检查成品与正文是否一致。有误时返回修改文案或素材。',output:'用户确认的发布内容'},
  publish:{title:'平台发布与记录',owner:'Gravity · 发布工作区',input:'确认后的内容、目标平台、账号和素材',
    action:'用户核对账号与素材后按平台支持的方式发布，在发布记录中跟踪结果，区分已提交、平台审核与发布完成。',output:'发布状态、平台记录及可核对的作品链接（如有）'},
} satisfies Record<string,Stage>;

type StepId = keyof typeof steps;
const paths = {
  article:{name:'纯文案',icon:FileText,steps:['brief','sources','copy','review','publish']},
  illustrated:{name:'图文配图',icon:Images,steps:['brief','sources','copy','image','review','publish']},
  video:{name:'视频制作向导',icon:Clapperboard,steps:['brief','sources','script','trial','final','review','publish']},
  materials:{name:'自有素材制作',icon:GalleryVerticalEnd,steps:['brief','sources','materialPlan','compose','review','publish']},
  queue:{name:'Vedmax 分镜队列',icon:ListVideo,steps:['brief','sources','shotPlan','render','review','publish']},
} satisfies Record<string,{name:string;icon:typeof Images;steps:StepId[]}>;

export default function ContentProductionFlow({onConfigure}:{onConfigure:(node:EditorNode)=>void}) {
  const [route,setRoute]=useState<keyof typeof paths>('illustrated');
  const [selected,setSelected]=useState<StepId>('brief');
  const stages:StepId[]=paths[route].steps;
  const stage:Stage=steps[selected];
  function switchRoute(next:keyof typeof paths) {
    if (!(paths[next].steps as StepId[]).includes(selected)) setSelected('brief');
    setRoute(next);
  }
  return <section className={styles.flow} aria-label="内容制作流程">
    <div className={styles.routes} role="group" aria-label="选择制作路径">
      {(Object.keys(paths) as (keyof typeof paths)[]).map(key=>{
        const {name,icon:Icon}=paths[key];
        return <button key={key} type="button" aria-pressed={route===key} onClick={()=>switchRoute(key)}><Icon size={17}/>{name}</button>;
      })}
    </div>
    <div className={styles.workspace}>
      <ol className={styles.rail} aria-label={paths[route].name+'制作步骤'}>
        {stages.map((id,i)=><li key={id}><button type="button" aria-current={selected===id?'step':undefined}
          aria-controls="production-stage-details" onClick={()=>setSelected(id)}><span className={styles.number}>{i+1}</span>{steps[id].title}</button></li>)}
      </ol>
      <section id="production-stage-details" aria-label="环节详情" className={styles.detail}>
        <h3>{stage.title}</h3><p className={styles.owner}>{stage.owner}</p>
        <dl><dt>输入</dt><dd>{stage.input}</dd><dt>制作过程</dt><dd>{stage.action}</dd>
        <dt>交付 <ArrowDown size={13} aria-hidden="true"/></dt><dd>{stage.output}</dd></dl>
        {stage.controls && <div className={styles.controls}>{Object.entries(stage.controls).map(([node,label])=>
          <button key={node} type="button" onClick={()=>onConfigure(node as EditorNode)}><SlidersHorizontal size={15}/>{label}<ArrowRight size={14}/></button>)}</div>}
        {stage.requests && <Link className={styles.requests} href="/admin/production">查看生成请求 <ArrowRight size={15}/></Link>}
      </section>
    </div>
  </section>;
}

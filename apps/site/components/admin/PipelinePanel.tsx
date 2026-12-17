'use client';
import {defaults,videoModels,imageModels,vedmaxImageModel,type Pipeline,type Block} from '../../../../packages/core/src/admin/vedmaxPipeline';
import {type Workflow} from '../../../../packages/core/src/admin/vedmaxWorkflow';
import styles from './VedmaxGraph.module.css';

const labels={script:'用户脚本',subject:'主体描述',style:'风格要求'};
type Stage='prepared'|'references'|'shots'|'delivery'|'image'|'video';
export default function PipelinePanel({stage,graph,update}:{stage:Stage;graph:Workflow;update:(pipeline:Pipeline)=>void}){
  const p=graph.pipeline??defaults;
  function change<K extends keyof Pipeline>(key:K,value:Pipeline[K]){update({...p,[key]:value});}
  function move(index:number,direction:number){
    const order=[...p.order];
    [order[index],order[index+direction]]=[order[index+direction],order[index]];
    change('order',order);
  }
  if(stage==='delivery')return <p>图片通过画面检查、视频完成并下载后写入素材库。有来源任务时关联任务，批量结果保留批次、版本和页序号。</p>;
  if(stage==='prepared')return <div className={styles.rules}><h4>提示词组装顺序</h4>
    {p.order.map((block:Block,i)=><div key={block} className={styles.rule}><strong>{i+1} · {labels[block]}</strong>
      <button disabled={i===0} aria-label={'上移'+labels[block]} onClick={()=>move(i,-1)}>上移</button>
      <button disabled={i===2} aria-label={'下移'+labels[block]} onClick={()=>move(i,1)}>下移</button>
      {block!=='script' && <textarea aria-label={labels[block]} maxLength={1000} value={p[block]} onChange={e=>change(block,e.target.value)}/>}</div>)}
  </div>;
  if(stage==='image'||stage==='video')return <label>默认模型<select value={stage==='image'?p.imageModel:p.videoModel} onChange={e=>stage==='image'?change('imageModel',e.target.value as Pipeline['imageModel']):change('videoModel',e.target.value as Pipeline['videoModel'])}>
    {stage==='image' ? imageModels.map(model=><option key={model} value={model}>{model==='auto'?'沿用图片质量和来源设置':vedmaxImageModel[model]}</option>)
      : videoModels.map(model=><option key={model} value={model}>{model}</option>)}</select></label>;
  return <div className={styles.rules}>
    {stage==='references'?<>
      <p>图片生成使用人物图作为 reference_image。视频生成按下面的规则接收素材。</p>
      <label>视频图片输入<select value={p.imageRole} onChange={e=>change('imageRole',e.target.value as Pipeline['imageRole'])}><option value="reference">参考图列表</option><option value="first">指定首帧（单图）</option></select></label>
      {p.imageRole==='reference' && <label>参考图顺序<select value={String(p.portraitFirst)} onChange={e=>change('portraitFirst',e.target.value==='true')}><option value="false">风格参考图优先</option><option value="true">人物图优先</option></select></label>}
      <label>视频素材输入<select value={p.videoRole} onChange={e=>change('videoRole',e.target.value as Pipeline['videoRole'])}><option value="optional">有参考视频时传入</option><option value="required">必须提供参考视频</option><option value="disabled">关闭参考视频输入</option></select></label>
    </>:<>
      <label>默认分镜时长<select value={p.shotSeconds??0} onChange={e=>change('shotSeconds',Number(e.target.value)||undefined)}><option value={0}>模型默认</option>{[5,6,10,15].map(n=><option value={n} key={n}>{n} 秒</option>)}</select></label>
      <label>后续分镜<select value={p.continuity} onChange={e=>change('continuity',e.target.value as Pipeline['continuity'])}><option value="independent">各镜独立生成</option><option value="previous">追加上一镜尾帧作为参考图</option></select></label></>}
  </div>;
}

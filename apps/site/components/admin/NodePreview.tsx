'use client';
import {useState} from 'react';
import {assemblePrompt, defaults, mapVideoMedia} from '../../../../packages/core/src/admin/vedmaxPipeline';
import {resolveInputs, videoSubmission, type Workflow} from '../../../../packages/core/src/admin/vedmaxWorkflow';
import styles from './VedmaxGraph.module.css';

const titles = {prepared:'预览组装结果', references:'预览素材映射', shots:'预览分镜请求', video:'预览分镜请求', image:'预览图片提示词'};
export default function NodePreview({stage,graph}:{stage:keyof typeof titles|'raw'|'delivery';graph:Workflow}) {
  const [script,setScript]=useState('主角在窗边打开信封。');
  const [shot,setShot]=useState('2');
  const [samples,setSamples]=useState({portrait:true,style:false,video:true});
  if(stage==='raw'||stage==='delivery') return null;
  const pipeline=graph.pipeline??defaults;
  const withMedia=stage==='shots'||stage==='references'||stage==='video';
  function result() {
    if(stage==='prepared') return assemblePrompt(pipeline,graph.whitespace==='trim'?script.trim():script);
    if(stage==='image') return resolveInputs(graph,'image',script).prompt;
    try {
      const media=mapVideoMedia(pipeline,pipeline.videoModel,samples.style?['风格参考图']:[],
        samples.portrait?'人物参考图':undefined,samples.video?'上传的参考视频':undefined,
        pipeline.continuity==='previous'&&shot==='2'?'上一镜尾帧':undefined);
      if(stage==='references'){
        const rows = [
          ...(media.first_frame_url ? [['首帧',media.first_frame_url]] : []),
          ...(media.reference_image_urls??[]).map((image,i)=>['参考图 '+(i+1),image]),
          ...(media.reference_video_url ? [['参考视频',media.reference_video_url]] : []),
        ];
        if(!rows.length) return '当前示例不传参考素材。';
        return <dl className={styles.mapping}>{rows.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
      }
      return JSON.stringify(videoSubmission(graph,{prompt:script},media),null,2);
    } catch(error) { return <span className={styles.previewIssue}>无法生成此示例：{(error as Error).message}</span>; }
  }
  return <details className={styles.previewPanel}>
    <summary>{titles[stage]}{withMedia && ' · '+pipeline.videoModel}</summary>
    <div className={styles.rules}>
      {stage!=='references' && <label>测试用提示词<textarea value={script} onChange={e=>setScript(e.target.value)}/></label>}
      {withMedia && <>
        {pipeline.continuity==='previous' && <label>预览分镜<select value={shot} onChange={e=>setShot(e.target.value)}><option value="1">第一镜</option><option value="2">第二镜</option></select></label>}
        <div className={styles.sampleInputs}>{(['portrait','style','video'] as const).map((key,i)=><label key={key}>
          <input type="checkbox" checked={samples[key]} onChange={e=>setSamples({...samples,[key]:e.target.checked})}/>{['示例人物图','示例风格图','示例视频'][i]}</label>)}</div>
      </>}
      {stage==='references'?<div aria-live="polite">{result()}</div>:<output>{result()}</output>}
    </div>
  </details>;
}

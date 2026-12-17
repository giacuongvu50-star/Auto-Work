export const imageModels = ['auto','image-01','image-01-live','codex-image'] as const;
// Persisted workflow IDs also identify the desktop usage buckets.
export const vedmaxImageModel = {
  'image-01': 'MiniMax-H3-Image',
  'image-01-live': 'MiniMax-H3-Image-Highspeed',
  'codex-image': 'codex-image',
} as const;
export const videoModels = ['MiniMax-H3','MiniMax-H3-Lite','MiniMax-H3-Highspeed','MiniMax-H3-Max','wan3.0-video'] as const;
export const blocks = ['script','subject','style'] as const;
export type Block = typeof blocks[number];
export type Pipeline = {
  order: Block[]; subject:string; style:string;
  imageModel:typeof imageModels[number]; videoModel:typeof videoModels[number];
  portraitFirst:boolean; imageRole:'reference'|'first'; videoRole:'optional'|'required'|'disabled';
  continuity:'independent'|'previous'; shotSeconds?:number;
};
export const defaults:Pipeline = {
  order:[...blocks],subject:'',style:'',imageModel:'auto',videoModel:'MiniMax-H3-Lite',
  portraitFirst:false,imageRole:'reference',videoRole:'optional',continuity:'independent',
};
export function pipelineIssue(p:Pipeline) {
  if(p.imageRole==='first' && p.videoRole!=='disabled')return '首帧模式无法同时接收参考视频，请将视频输入设为关闭，或改用参考图模式。';
  if(p.imageRole==='first' && p.continuity==='previous')return '上一镜尾帧作为参考图传入，无法与指定首帧同时使用。';
  return '';
}
export function parsePipeline(value:Pipeline,mode:'published'|'draft'='published'):Pipeline {
  if(!value || !Array.isArray(value.order) || value.order.length!==3 || new Set(value.order).size!==3 ||
    value.order.some(b=>!blocks.includes(b)) || typeof value.subject!=='string' || value.subject.length>1000 ||
    typeof value.style!=='string'||value.style.length>1000||!imageModels.includes(value.imageModel)||
    !videoModels.includes(value.videoModel)||typeof value.portraitFirst!=='boolean'||
    !['reference','first'].includes(value.imageRole)||!['optional','required','disabled'].includes(value.videoRole)||
    !['independent','previous'].includes(value.continuity))throw Error('节点配置无效');
  if (value.shotSeconds!==undefined && ![5,6,10,15].includes(value.shotSeconds))throw Error('分镜时长无效');
  const problem=pipelineIssue(value);
  if(problem && mode==='published')throw Error(problem);
  const {order,subject,style,imageModel,videoModel,portraitFirst,imageRole,videoRole,continuity}=value;
  return {order,subject,style,imageModel,videoModel,portraitFirst,imageRole,videoRole,continuity,...(value.shotSeconds?{shotSeconds:value.shotSeconds}:{})};
}
export function assemblePrompt(p:Pipeline,script:string) {
  return p.order.map(k=>k==='script'?script:p[k].trim()).filter(Boolean).join('\n\n');
}
export function mapVideoMedia(p:Pipeline,model:string,frames:string[],portrait?:string,video?:string,tail?:string):{first_frame_url?:string;reference_image_urls?:string[];reference_video_url?:string} {
  const issue=pipelineIssue(p);
  if(issue)throw Error(issue);
  if(!video && p.videoRole==='required')throw Error('此流程要求上传参考视频。');
  if(video && p.videoRole==='disabled')throw Error('此流程关闭了参考视频输入，请调整素材或流程。');
  const images=[...new Set((p.portraitFirst?[portrait,...frames,tail]:[...frames,portrait,tail]).filter((v):v is string=>Boolean(v)))];
  if(p.imageRole==='first'){
    if(images.length!==1)throw Error('首帧模式每镜必须提供一张图片。');
    return {first_frame_url:images[0]};
  }
  const limit=model==='wan3.0-video'?10:9;
  if(images.length>limit)throw Error(model+' 最多可接收 '+limit+' 张参考图。');
  return {reference_image_urls:images.length?images:undefined,reference_video_url:video};
}

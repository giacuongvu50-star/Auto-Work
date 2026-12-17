import type {ProductionBrief} from '@gravity/core';
import {executeMiniMax} from '@/lib/ai/executeMiniMax';

export async function renderArtReference(userId:string,brief:ProductionBrief,direction:string,identity?:string){
  const prompt='制作视频美术定稿参考图。只画剧本开场场景的一幅定场图，用于首镜参考。按指定画幅表现空间布局、主光方向和核心道具的初始状态。按关键动作检验初始构图：若有遮挡、接物或拉回，参与者在彼此可触及的位置，通道和遮挡边缘能从本机位看见；保留本镜所需的人物与道具，勿提前演到结果。其他场次、道具的后续状态和后期叠加说明仅供理解。留出准确界面的合成区域。完整画面，无标题、文字、分镜框或水印。风格：'+brief.style+'。\n'+direction;
  const response=await executeMiniMax(new Request('http://internal/production',{method:'POST',body:JSON.stringify({path:'/v1/image_generation',method:'POST',body:{model:'image-01',prompt,aspect_ratio:brief.ratio,...(identity?{subject_reference:[{image_file:identity}]}:{})}})}),{id:userId});
  if(!response.ok)throw Error('美术参考图生成失败');
  const bytes=Buffer.from((await response.json()).data?.image_base64?.[0]??'','base64');
  const mime=bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'png':bytes[0]===255&&bytes[1]===216?'jpeg':null;
  if(!mime||bytes.length>5_450_000)throw Error('美术参考图格式或大小无效');
  return 'data:image/'+mime+';base64,'+bytes.toString('base64');
}
